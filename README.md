# Disjunctus — Star Wars: Blades in the Dark (Deep Cuts)

Foundry VTT **(V13–V14)** game system for Disjunctus.

## Installing in Foundry VTT

1. Make sure the GitHub repository (`DaTedinator/foundry-disjunctus`) is **public** (so Foundry can download release files without authentication) and has at least one published `v*` release.
2. In Foundry VTT Setup, go to **Game Systems → Install System**.
3. Paste the **Manifest URL** at the bottom:
   ```text
   https://github.com/DaTedinator/foundry-disjunctus/releases/latest/download/system.json
   ```
4. Click **Install**.
5. Create a new World using **Disjunctus — Star Wars: Blades in the Dark (Deep Cuts)** and launch it as GM.

## Importing Vault Content

Once inside your world as GM, run this in a Script Macro or the browser console (`F12`):

```js
await game.disjunctus.importVaultData();
```

This imports (or non-destructively updates) all Abilities, Force Powers, Crew Abilities, Upgrades, Gear, Skills, Classes, Heritages, Factions, Tutors, NPCs, and Zones from `data/vault-data.json`.

## Releasing Updates

When you have new code or Obsidian vault changes:

```bash
# 1. If obsidian_vault changed, rebuild disjunctus/data/vault-data.json
npm run packs:build

# 2. Bump "version" in package.json and disjunctus/system.json (e.g. 0.1.1)
#    (also update the download URL version in disjunctus/system.json)

# 3. Commit, tag, and push — GitHub Actions builds & publishes the release
git add -A
git commit -m "Release v0.1.1"
git tag v0.1.1
git push origin master --tags
```

Once the **Release Foundry System** workflow finishes (~30 seconds), click **Update** on Disjunctus in Foundry's **Game Systems** tab. If vault content changed, re-run `await game.disjunctus.importVaultData()` inside your world as GM.
