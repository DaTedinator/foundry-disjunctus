import type { DisjunctusActor } from "../documents/actor.js";
import { buildEnterTemptationPublicLog, recordSheetChange } from "../logging/change-log.js";
import { evaluateDarkSideAct } from "../logic/stress.js";
import { getCharacterSystem } from "../types/system.js";

const DARK_SIDE_QUESTIONS: readonly string[] = [
  "Did the action harm a sentient, living character?",
  "Did the action harm a character that was at your mercy?",
  "Did the action cause serious harm to a character?",
  "Was the action unnecessary to protect yourself or another character from an immediate, obvious threat?",
  "Was the action deliberate and the result intended?",
] as const;

/**
 * Prompt the 5-question Dark Side Act check when using the Force.
 *
 * - 0–2 yeses: local notification only (no chat message posted).
 * - 3–5 yeses: applies Stress/Temptation/Trauma and posts transgression summary to chat.
 *
 * @param actor - Character Actor performing the Force action.
 */
export async function promptDarkSideCheck(actor: DisjunctusActor): Promise<void> {
  const checkboxes = DARK_SIDE_QUESTIONS.map(
    (q, i) => `
      <div class="form-group">
        <label><input type="checkbox" name="q${i}" /> ${q}</label>
      </div>
    `,
  ).join("");

  const content = `
    <form class="disjunctus-roll-dialog">
      <p>Answer each question that applies to this use of the Force:</p>
      ${checkboxes}
    </form>
  `;

  const yesCount = (await foundry.applications.api.DialogV2.wait({
    window: { title: "Dark Side Act Check" },
    content,
    buttons: [
      {
        action: "evaluate",
        label: "Evaluate",
        default: true,
        callback: (_event, _button, dialog): number => {
          const inputs = dialog.element.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
          let count = 0;
          inputs.forEach((input) => {
            if (input.checked) count += 1;
          });
          return count;
        },
      },
      { action: "cancel", label: "Cancel" },
    ],
    rejectClose: false,
  })) as number | string | null;

  if (typeof yesCount !== "number") return;

  const severity = evaluateDarkSideAct(yesCount);
  if (severity.kind === "none") {
    ui.notifications.info("No Dark Side transgression.");
    return;
  }

  const sys = getCharacterSystem(actor);
  const actualized = sys.actualized;
  if (sys.tempted) {
    await actor.exitTemptationWithTrauma();
  } else if (severity.enterTemptation && !actualized) {
    await actor.update({ "system.tempted": true });
    await recordSheetChange(
      "stress",
      actor,
      "Tempted: No → Yes",
      "system.tempted",
      false,
      true,
      undefined,
      { publicLog: buildEnterTemptationPublicLog(actor, "Dark Side Act") },
    );
  } else if (severity.stressCost > 0) {
    await actor.adjustStress(severity.stressCost);
  }

  let outcomeHtml = "";
  if (sys.tempted) {
    outcomeHtml = "Triggered <strong>Trauma</strong> and exited <strong>Temptation</strong>.";
  } else if (severity.enterTemptation && !actualized) {
    outcomeHtml = "Immediately entered <strong>Temptation</strong>.";
  } else if (severity.enterTemptation && actualized) {
    outcomeHtml = "Already <strong>Actualized</strong> — cannot enter Temptation (Stress unchanged).";
  } else {
    outcomeHtml = `Took <strong>${severity.stressCost} Stress</strong>.`;
  }

  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `
      <div class="disjunctus-chat-card">
        <h3>Dark Side Act — ${severity.kind.toUpperCase()} Transgression (${yesCount}/5)</h3>
        <p>${outcomeHtml}</p>
      </div>
    `,
  });
}
