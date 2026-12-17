/**
 * Stamps the release's version and download links into the staged `dist/module.json`, so the manifest
 * attached to a GitHub release points at that release's own zip.
 *
 * Usage: node ./tools/release-manifest.mjs <tag> <repository url>
 * e.g. node ./tools/release-manifest.mjs v1.2.0 https://github.com/LDMonay/item-piles-escalation
 */
import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const [tag, repositoryUrl] = process.argv.slice(2);
if (!tag || !repositoryUrl) {
    console.error("Usage: node ./tools/release-manifest.mjs <tag> <repository url>");
    process.exit(1);
}

const file = path.resolve(process.cwd(), "dist", "module.json");
const manifest = JSON.parse(await fs.readFile(file, "utf8"));

manifest.version = tag.replace(/^v/, "");
manifest.url = repositoryUrl;
manifest.manifest = `${repositoryUrl}/releases/latest/download/module.json`;
manifest.download = `${repositoryUrl}/releases/download/${tag}/module.zip`;

await fs.writeFile(file, `${JSON.stringify(manifest, null, 4)}\n`);
console.log(`Set dist/module.json to version ${manifest.version}, downloading from ${manifest.download}`);
