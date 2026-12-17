/**
 * Item Piles: Escalation
 *
 * Registers the ESCALATION : Locked & Loaded system with Item Piles.
 *
 * Escalation items have no quantity, price or currency. Units are built against a point budget, and a unit's
 * spent points are the sum of its items' `system.pointCost` (plus `system.extrasCost` on abilities), skipping
 * items with `system.ignoreCost`. The integration follows from that:
 *
 * - Every item has a quantity of 1, kept in a module flag: nothing stacks, so every item moves as a single item.
 * - No currency and no price attribute: merchants act as armories that hand items out for free, while the
 *   item's point cost is shown in its own columns. A unit taking an item spends points through the system's
 *   own point tracking, so charging a currency on top would count the cost twice. GMs who want an economy can
 *   still add currencies in the Item Piles settings.
 * - Weapons, equipment and armor can be looted, and so can abilities, skills and unit templates, which a unit
 *   can learn. Only barks (a unit's voice lines) stay out of piles.
 *
 * Unit templates need extra care, because the system acts on them when they are created or deleted. See
 * {@link patchUnitTemplates} and {@link registerTemplateGuards}.
 */

const MODULE_ID = "item-piles-escalation";
const SYSTEM_ID = "escalation";
const SOCKET = `module.${MODULE_ID}`;

const TEMPLATE_TYPE = "unitTemplate";

/**
 * Where Item Piles reads and writes an item's quantity. Escalation items have no quantity field, and Item Piles
 * reads a missing quantity as 0: dropping an item from a sheet then records "0 moved", so the new pile comes up
 * empty while the item is still deleted from the sheet. Every item carries a quantity of 1 here instead.
 */
const QUANTITY_PATH = `flags.${MODULE_ID}.quantity`;

/** Item types that never appear in piles: barks are a unit's voice lines, not something it can hand over. */
const FILTERED_ITEM_TYPES = ["bark"];

/** Item types Item Piles can hand around. None of them carry a quantity, so none of them stack. */
const TRANSFERABLE_ITEM_TYPES = ["weapon", "equipment", "armor", "ability", "skill", TEMPLATE_TYPE];

/**
 * Whether an actor is an Item Piles pile, vault or merchant rather than a playable unit.
 *
 * @param {Actor|null|undefined} actor
 * @returns {boolean}
 */
function isItemPile(actor) {
    return Boolean(actor) && Boolean(game.itempiles?.API.isValidItemPile(actor));
}

/* -------------------------------------------- */
/*  Item quantity                               */
/* -------------------------------------------- */

/**
 * Give every item a quantity of 1 at {@link QUANTITY_PATH} as its data is loaded, unless it already has one.
 * This runs through the document's migration step, so it covers world items, items on actors and unlinked
 * tokens, and items built from drag data, without writing anything to the database until the item is next
 * saved in full. Partial updates are left alone.
 *
 * It has to be installed on `init`: Foundry builds the world's documents before the `setup` hook.
 */
function seedItemQuantities() {
    const ItemClass = CONFIG.Item.documentClass;
    const original = ItemClass.migrateData;

    ItemClass.migrateData = function (source, options) {
        if (source && typeof source === "object" && !options?.partial && !FILTERED_ITEM_TYPES.includes(source.type)) {
            const flags = (source.flags ??= {});
            const moduleFlags = (flags[MODULE_ID] ??= {});
            if (!Number.isFinite(moduleFlags.quantity)) moduleFlags.quantity = 1;
        }
        return original.call(this, source, options);
    };
}

Hooks.once("init", seedItemQuantities);

/* -------------------------------------------- */
/*  Unit template handling                      */
/* -------------------------------------------- */

/**
 * Adjust the system's unit template behavior on Item Piles actors. On a unit, a template is a one-per-actor
 * profile: creating it copies its stored base items onto the unit, and deleting it removes them again. On a
 * pile, a template is just loot:
 *
 * - A pile may hold any number of templates. The system refuses a second template on any actor that already
 *   has one, which would make the transfer drop the item: the source loses it and the pile never gets it.
 * - A template is never applied to a pile. Applying it would spill its base items into the pile as loose loot.
 * - Removing a template from a pile leaves the pile's other items alone. A unit turned into a loot pile keeps
 *   the gear its template gave it, and that gear should stay lootable after someone takes the template.
 */
function patchUnitTemplates() {
    const ActorClass = CONFIG.Actor.documentClass;
    const ItemClass = CONFIG.Item.documentClass;

    // ESCItem#_preCreate refuses a template when `actor.template` is set. Piles report no template.
    const templateGetter = Object.getOwnPropertyDescriptor(ActorClass.prototype, "template")?.get;
    if (templateGetter) {
        Object.defineProperty(ActorClass.prototype, "template", {
            configurable: true,
            get() {
                return isItemPile(this) ? null : templateGetter.call(this);
            },
        });
    } else {
        console.warn(`${MODULE_ID} | ESCActor#template not found; piles may refuse a second unit template`);
    }

    for (const method of ["applyToActor", "_removeTemplateItems"]) {
        const original = ItemClass.prototype[method];
        if (typeof original !== "function") {
            console.warn(`${MODULE_ID} | ESCItem#${method} not found; unit templates in piles may misbehave`);
            continue;
        }
        ItemClass.prototype[method] = function (...args) {
            if (this.type === TEMPLATE_TYPE && isItemPile(this.parent)) return Promise.resolve();
            return original.apply(this, args);
        };
    }
}

/**
 * Find why an actor can't receive the unit templates in a set of incoming items, if there's a reason.
 *
 * @param {Actor} actor - The actor receiving the items.
 * @param {object[]} incoming - Item data, or Item Piles entries wrapping it in `item`.
 * @returns {string|null} - A localization key for the warning, or null if the transfer is fine.
 */
function getTemplateConflict(actor, incoming) {
    if (!(actor instanceof Actor) || isItemPile(actor)) return null;
    const templates = (incoming ?? []).filter((entry) => (entry?.item ?? entry)?.type === TEMPLATE_TYPE).length;
    if (!templates) return null;
    if (actor.template) return "ITEM-PILES-ESCALATION.Warnings.TemplateAlreadyPresent";
    if (templates > 1) return "ITEM-PILES-ESCALATION.Warnings.TemplateMultiple";
    return null;
}

/**
 * Warn about a refused transfer. Item Piles runs most transfers on the GM's client, so the warning is also
 * sent to every client, and each user who owns the receiving actor sees it.
 *
 * @param {Actor} actor
 * @param {string} key
 */
function warnTemplateConflict(actor, key) {
    showTemplateWarning(actor.name, key);
    game.socket.emit(SOCKET, { action: "templateWarning", actorUuid: actor.uuid, name: actor.name, key });
}

function showTemplateWarning(name, key) {
    ui.notifications.warn(game.i18n.format(key, { actor: name }));
}

/**
 * Check one side of a transaction, warning and returning false to cancel it on a conflict.
 *
 * @param {Actor} actor
 * @param {object[]} incoming
 * @returns {false|undefined}
 */
function guard(actor, incoming) {
    const conflict = getTemplateConflict(actor, incoming);
    if (!conflict) return;
    warnTemplateConflict(actor, conflict);
    return false;
}

/**
 * Cancel any Item Piles transfer that would give a unit a second unit template. The system refuses to create
 * it, while Item Piles has already removed it from the source, so it would be lost.
 *
 * Player-to-player trades commit without a pre-hook, so they can't be checked here.
 */
function registerTemplateGuards() {
    const HOOKS = game.itempiles.hooks;

    Hooks.on(HOOKS.ITEM.PRE_GIVE, (source, target, itemData) => guard(target, [itemData]));
    Hooks.on(HOOKS.ITEM.PRE_ADD, (target, itemsToCreate) => guard(target, itemsToCreate));
    for (const hook of [HOOKS.ITEM.PRE_TRANSFER, HOOKS.ITEM.PRE_TRANSFER_ALL, HOOKS.PRE_TRANSFER_EVERYTHING]) {
        Hooks.on(hook, (source, sourceUpdates, target, targetUpdates) => guard(target, targetUpdates?.itemsToCreate));
    }
    Hooks.on(HOOKS.ITEM.PRE_TRADE, (seller, sellerUpdates, buyer, buyerUpdates) => {
        if (guard(buyer, buyerUpdates?.itemsToCreate) === false) return false;
        return guard(seller, sellerUpdates?.itemsToCreate);
    });

    game.socket.on(SOCKET, (data) => {
        if (data?.action !== "templateWarning") return;
        const actor = fromUuidSync(data.actorUuid);
        if (actor?.isOwner) showTemplateWarning(data.name, data.key);
    });
}

/* -------------------------------------------- */
/*  Integration                                 */
/* -------------------------------------------- */

Hooks.once("item-piles-ready", async () => {
    patchUnitTemplates();
    registerTemplateGuards();

    const baseConfig = {
        // The actor type used for the default item pile actor created on the first item drop.
        ACTOR_CLASS_TYPE: "unit",

        // Escalation has no dedicated loot type; equipment is the closest general-purpose item.
        ITEM_CLASS_LOOT_TYPE: "equipment",
        ITEM_CLASS_WEAPON_TYPE: "weapon",
        ITEM_CLASS_EQUIPMENT_TYPE: "equipment",

        // Escalation items have no quantity, so this module keeps one at 1 on every item (see
        // seedItemQuantities). No item type defines it in its schema, so Item Piles never stacks anything.
        ITEM_QUANTITY_ATTRIBUTE: QUANTITY_PATH,

        // No price attribute: merchant items cost nothing in currency. See the note at the top of this file.
        ITEM_PRICE_ATTRIBUTE: "",

        ITEM_FILTERS: [
            {
                path: "type",
                filters: FILTERED_ITEM_TYPES.join(","),
            },
        ],

        ITEM_SIMILARITIES: ["name", "type"],

        // Already implied by the missing quantity; listed so the Item Piles settings show it explicitly.
        UNSTACKABLE_ITEM_TYPES: TRANSFERABLE_ITEM_TYPES,

        CURRENCIES: [],
        SECONDARY_CURRENCIES: [],

        PILE_DEFAULTS: {
            // Nothing stacks, so a quantity column would only ever show 1.
            displayQuantity: "alwaysno",
            merchantColumns: [
                {
                    label: "ESC.PointCost",
                    path: "system.pointCost",
                    formatting: "{#}",
                    buying: true,
                    selling: true,
                    // Items flagged "Ignore Cost" don't count toward a unit's points.
                    condition: {
                        path: "system.ignoreCost",
                        value: true,
                        placeholder: "—",
                    },
                },
                {
                    // An ability also charges for its enabled extras. Only abilities have this, and only
                    // non-zero values are shown.
                    label: "ITEM-PILES-ESCALATION.Columns.Extras",
                    path: "system.extrasCost",
                    formatting: "{#}",
                    buying: true,
                    selling: true,
                    mapping: { 0: "" },
                    condition: {
                        path: "system.ignoreCost",
                        value: true,
                        placeholder: "",
                    },
                },
            ],
        },

        // Runs whenever an item is added to an actor through Item Piles, piles included.
        ITEM_TRANSFORMER: async (itemData) => {
            // Picking gear up doesn't put it in hand. Clearing Handling also keeps a looted item from granting
            // benefits that require handling until the unit actually takes it up.
            if (itemData?.system?.handling !== undefined) {
                itemData.system.handling = false;
            }

            // Gear copied from a unit template is flagged so removing the template removes it again. Once it
            // has left that unit it is ordinary gear: keeping the flag would let the new owner's template
            // delete it, and would stop a template from applying to that owner.
            if (itemData?.flags?.[SYSTEM_ID]?.fromTemplate !== undefined) {
                delete itemData.flags[SYSTEM_ID].fromTemplate;
            }

            return itemData;
        },

        SYSTEM_HOOKS: () => {
            // The unit sheet builds its item and effect context menus with ApplicationV2#_createContextMenu, which
            // fires `get{SheetClass}ContextOptions` for both. Only item rows carry `data-item-id`.
            Hooks.on("getESCUnitSheetContextOptions", (sheet, menuItems) => {
                const getItem = (target) => {
                    const itemId = target?.dataset?.itemId;
                    return itemId ? sheet.actor?.items.get(itemId) : null;
                };

                menuItems.push({
                    label: "ITEM-PILES.ContextMenu.GiveToCharacter",
                    icon: '<i class="fas fa-user"></i>',
                    visible: (target) => {
                        const item = getItem(target);
                        return Boolean(item) && sheet.actor.isOwner && !game.itempiles.API.isItemInvalid(item);
                    },
                    onClick: (event, target) => {
                        const item = getItem(target);
                        if (item) return game.itempiles.API.giveItem(item);
                    },
                });
            });
        },
    };

    // Keyed by Escalation system version. Item Piles uses the newest entry whose key is not older than the
    // running system version, falling back to "latest". Bump VERSION whenever this configuration changes so
    // Item Piles re-applies it to existing worlds.
    const VERSIONS = {
        latest: {
            ...baseConfig,
            VERSION: "1.2.0",
        },
    };

    for (const [version, data] of Object.entries(VERSIONS)) {
        await game.itempiles.API.addSystemIntegration(data, version);
    }

    console.log(`${MODULE_ID} | Registered Escalation system integration with Item Piles`);
});
