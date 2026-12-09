/**
 * Foundry VTT Macro: Start Downtime
 *
 * Resets Downtime action tracking and Edge for every Character Actor, activates the
 * "Downtime" scene, and—if any Mission clocks exist—prompts the GM with a list
 * of all Mission clocks to confirm deleting those clocks and their scene tokens.
 */
(async () => {
  if (!game.user?.isGM) {
    ui.notifications.warn("Only the GM can run the Start Downtime macro.");
    return;
  }

  const characters = game.actors.filter((a) => a.type === "character");
  for (const actor of characters) {
    await actor.update({
      "system.downtime.actionsTaken": 0,
      "system.downtime.extraCoinActions": 0,
      "system.downtime.spendCoin": false,
      "system.edge.value": 0,
    });
  }

  const downtimeScene = game.scenes.find(
    (s) => s.name.trim().toLowerCase() === "downtime",
  );
  if (downtimeScene) {
    await downtimeScene.activate();
  } else {
    ui.notifications.warn('Scene "Downtime" not found.');
  }

  const missionClocks = game.actors.filter(
    (a) =>
      a.type === "clock" &&
      typeof a.system?.category === "string" &&
      a.system.category.startsWith("mission-"),
  );

  let deletedClocks = 0;
  let deletedTokens = 0;

  if (missionClocks.length > 0) {
    const clockIdSet = new Set(missionClocks.map((c) => c.id));
    const tokensByScene = new Map();
    const tokenCountByClockId = new Map();

    for (const scene of game.scenes) {
      const ids = [];
      for (const token of scene.tokens) {
        if (token.actorId && clockIdSet.has(token.actorId)) {
          ids.push(token.id);
          tokenCountByClockId.set(
            token.actorId,
            (tokenCountByClockId.get(token.actorId) ?? 0) + 1,
          );
        }
      }
      if (ids.length > 0) {
        tokensByScene.set(scene, ids);
      }
    }

    const esc = foundry.utils.escapeHTML;
    const categoryLabel = (cat) => {
      if (cat === "mission-good") return "Good";
      if (cat === "mission-bad") return "Bad";
      return "Other";
    };

    const listItems = missionClocks
      .map((clock) => {
        const val = Number(clock.system?.value ?? 0) || 0;
        const max = Math.max(1, Number(clock.system?.max ?? 4) || 4);
        const count = Math.max(1, Number(clock.system?.count ?? 1) || 1);
        const tokenCount = tokenCountByClockId.get(clock.id) ?? 0;
        const tokenNote =
          tokenCount > 0
            ? ` — ${tokenCount} token${tokenCount === 1 ? "" : "s"}`
            : "";
        return `<li><strong>${esc(clock.name)}</strong> (${categoryLabel(clock.system?.category)}, ${val}/${max * count}${tokenNote})</li>`;
      })
      .join("");

    const content = `
      <p>Found <strong>${missionClocks.length}</strong> Mission clock${missionClocks.length === 1 ? "" : "s"}. Delete all Mission clocks and their placed tokens?</p>
      <ul style="max-height: 240px; overflow-y: auto; margin: 0.5rem 0; padding-left: 1.25rem;">
        ${listItems}
      </ul>
    `;

    const confirmed = await foundry.applications.api.DialogV2.confirm({
      window: { title: "Delete Mission Clocks?" },
      content,
      yes: { label: "Delete All", icon: "fas fa-trash" },
      no: { label: "Keep Clocks", default: true },
      rejectClose: false,
    });

    if (confirmed) {
      for (const [scene, tokenIds] of tokensByScene.entries()) {
        await scene.deleteEmbeddedDocuments("Token", tokenIds);
        deletedTokens += tokenIds.length;
      }
      await Actor.deleteDocuments(missionClocks.map((c) => c.id));
      deletedClocks = missionClocks.length;
      ui.notifications.info(
        `Deleted ${deletedClocks} Mission clock(s) and ${deletedTokens} token(s).`,
      );
    }
  }

  const sceneNote = downtimeScene ? ` Activated "${downtimeScene.name}".` : "";
  ui.notifications.info(
    `Downtime started: reset Downtime actions and Edge on ${characters.length} character(s).${sceneNote}`,
  );
})();
