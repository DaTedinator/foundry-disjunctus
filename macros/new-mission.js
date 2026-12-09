/**
 * Foundry VTT Macro: New Mission
 *
 * Clears Load for every Character Actor (unchecking carried Gear, clearing carried
 * Crew Armory IDs and Supply keys, and resetting Load selection to `""`) and
 * activates the "Mission Control" scene.
 */
(async () => {
  if (!game.user?.isGM) {
    ui.notifications.warn("Only the GM can run the New Mission macro.");
    return;
  }

  const characters = game.actors.filter((a) => a.type === "character");
  let clearedCount = 0;

  for (const actor of characters) {
    const gearUpdates = actor.items
      .filter((i) => i.type === "gear" && i.system?.carried === true)
      .map((i) => ({ _id: i.id, "system.carried": false }));

    const load = actor.system?.load ?? {};
    const needsLoadReset =
      (load.selected ?? "") !== "" ||
      (Array.isArray(load.carriedArmoryIds) && load.carriedArmoryIds.length > 0) ||
      (Array.isArray(load.carriedSupplyKeys) && load.carriedSupplyKeys.length > 0);

    if (gearUpdates.length > 0) {
      await actor.updateEmbeddedDocuments("Item", gearUpdates);
    }
    if (needsLoadReset) {
      await actor.update({
        "system.load.selected": "",
        "system.load.carriedArmoryIds": [],
        "system.load.carriedSupplyKeys": [],
      });
    }
    if (gearUpdates.length > 0 || needsLoadReset) {
      clearedCount += 1;
    }
  }

  const missionScene = game.scenes.find(
    (s) => s.name.trim().toLowerCase() === "mission control",
  );
  if (missionScene) {
    await missionScene.activate();
  } else {
    ui.notifications.warn('Scene "Mission Control" not found.');
  }

  const sceneNote = missionScene ? ` Activated "${missionScene.name}".` : "";
  ui.notifications.info(
    `New Mission ready: cleared Load on ${clearedCount} character(s).${sceneNote}`,
  );
})();
