# Item Piles: Escalation

Adds support for the **ESCALATION : Locked & Loaded** system to [Item Piles](https://github.com/fantasycalendar/FoundryVTT-ItemPiles).

Item Piles is now system-agnostic: it needs a separate integration module for each game system. This module is the one for Escalation.

## Requirements

- Foundry VTT v14
- Escalation system 0.89+
- Item Piles 3.3.0+

## What it configures

| Setting | Value | Why |
| --- | --- | --- |
| Pile actor type | `unit` | Escalation's only actor type. |
| Loot / weapon / equipment item types | `equipment` / `weapon` / `equipment` | Escalation has no dedicated loot type. |
| Quantity attribute | `flags.item-piles-escalation.quantity` | Escalation items have no quantity, and Item Piles treats a missing quantity as 0, which makes dropped items vanish. This module gives every item (except barks) a quantity of 1 in that flag as it loads. Nothing stacks: every item moves on its own. |
| Price attribute | *(none)* | See [Merchants](#merchants). |
| Currencies | *(none)* | Escalation has no currency. |
| Item filters | `bark` | Barks are a unit's voice lines, not something it can hand over. Everything else can be looted, including abilities, skills and unit templates, which a unit can learn. |
| Pile defaults | Quantity column hidden; **Point Cost** and **Extras** merchant columns | Nothing stacks, and point cost is how Escalation values items. |

### Item handling

When an item is added to an actor through Item Piles:

- Its **Handling** state is cleared. Picking a weapon up doesn't put it in hand, and gear marked *Require Handling* won't grant its benefits until the unit actually takes it up.
- Gear that came from a unit template stops being marked as template gear. Once it has left that unit it is ordinary gear, so the new owner's template can't delete it.

### Unit templates

A unit template is a one-per-unit profile. When a unit gets one, its base stats and base items are applied to the unit. When the unit loses it, those base items are removed again. This module keeps that behavior for units and makes templates behave like plain loot in piles:

- A pile, vault or merchant can hold any number of unit templates, and they are never applied to it.
- Taking a template out of a pile leaves the pile's other items alone. When a dead unit is turned into a loot pile, the gear its template gave it stays lootable.
- A unit that takes a template gets the template's stats and base items, exactly as if it had been dropped on its sheet.
- A unit that gives a template away loses the base items it supplied, as it would when deleting the template.
- A transfer that would give a unit a second template, or two at once, is cancelled with a warning. Otherwise the system would refuse the item after Item Piles had already removed it from the source.

**Known gap:** player-to-player trades commit without any hook this module can cancel. Don't trade a unit template to a unit that already has one.

### Give to character

Right-click a weapon, equipment or armor row on a unit sheet and choose **Give To Character** to send it to another actor through Item Piles. The unit sheet only has a context menu on those rows. Abilities, skills and unit templates can be moved through piles and trades.

### Merchants

A unit's spent points are already the sum of its items' point costs, so it pays for an item as soon as it lands on its sheet. Charging a currency as well would count the cost twice. Merchants therefore act as **armories**: items are free in currency terms, and their cost is shown in its own columns.

- **Point Cost** is the item's base cost. Items marked *Ignore Cost* show `—`.
- **Extras** is the cost of an ability's enabled extras, which units also pay for. It is blank for everything else.

To run an economy anyway, add currencies and a price attribute in **Item Piles → Module Settings → System**. Those changes are kept until this module's integration version changes.

## Installation

Install it like any other module, then enable both **Item Piles** and **Item Piles: Escalation** in your world.

For development, copy or link this folder into your Foundry `Data/modules/item-piles-escalation` directory.

## Development notes

The whole integration is in [`scripts/module.js`](scripts/module.js). It registers on the `item-piles-ready` hook through `game.itempiles.API.addSystemIntegration`.

Unit template support wraps three system members on Item Piles actors only: `ESCActor#template`, `ESCItem#applyToActor` and `ESCItem#_removeTemplateItems`. If the system renames them, the module logs a warning, and templates in piles fall back to the system's default behavior.

When you change the configuration, bump `VERSION` in that file. Item Piles only re-applies an integration's defaults to an existing world when that version increases.
