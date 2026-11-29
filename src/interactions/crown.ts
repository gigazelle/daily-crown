import type {
  APIChatInputApplicationCommandGuildInteraction,
  APIInteractionResponse,
  APIModalSubmitGuildInteraction,
} from "discord-api-types/v10";
import {
  ComponentType,
  TextInputStyle,
} from "../discord/constants";
import { getGame, listGames } from "../db/queries";
import { parseMessage } from "../games/parse";
import { definitionFor, PRESETS } from "../games/registry";
import { computeStandings } from "../jobs/summarize";
import { puzzleTitle, summaryLines } from "../render/summary";
import { currentOpenPeriod } from "../time/schedule";
import { ephemeral, type FlatCommand, modal, modalValues, stringOption } from "./util";

export const TEST_MODAL_ID = "test";

export async function handleStandings(
  db: D1Database,
  interaction: APIChatInputApplicationCommandGuildInteraction,
  cmd: FlatCommand,
  nowMs: number,
): Promise<APIInteractionResponse> {
  const game = await getGame(db, interaction.guild_id, stringOption(cmd, "game") ?? "");
  const def = game && definitionFor(game);
  if (!game || !def) return ephemeral("That game isn't tracked here.");

  const period = currentOpenPeriod(nowMs, game.reset_time, game.timezone);
  const standings = await computeStandings({
    db,
    guildId: game.guild_id,
    gameKey: game.game_key,
    periodKey: period.key,
    startMs: period.startMs,
    endMs: nowMs + 1,
    direction: def.direction,
  });
  const nextReset = `<t:${Math.floor(period.endMs / 1000)}:R>`;
  if (!standings) return ephemeral(`No **${def.name}** results yet today. The summary posts ${nextReset}.`);

  const title = puzzleTitle(def, standings.puzzleId);
  return ephemeral(
    [
      `**${title}**, so far (updates every 15 minutes, summary ${nextReset}):`,
      ...summaryLines(standings.ranked, 25),
    ].join("\n"),
  );
}

export function handleTestCommand(): APIInteractionResponse {
  return modal({
    custom_id: TEST_MODAL_ID,
    title: "Test a share",
    components: [
      {
        type: ComponentType.ActionRow,
        components: [
          {
            type: ComponentType.TextInput,
            custom_id: "text",
            label: "Paste your share text",
            style: TextInputStyle.Paragraph,
            required: true,
            max_length: 4000,
          },
        ],
      },
    ],
  });
}

export async function handleTestModal(
  db: D1Database,
  interaction: APIModalSubmitGuildInteraction,
): Promise<APIInteractionResponse> {
  const text = modalValues(interaction.data.components).get("text") ?? "";
  const games = await listGames(db, interaction.guild_id);
  const tracked = games.map(definitionFor).filter((d) => d !== null);
  const defs = tracked.length > 0 ? tracked : Object.values(PRESETS);

  const results = parseMessage(text, defs);
  if (results.length === 0) {
    const scope = tracked.length > 0 ? "any game tracked here" : "any built-in game";
    return ephemeral(`I couldn't read a result for ${scope} in that text.`);
  }
  const byKey = new Map(defs.map((d) => [d.key, d]));
  const lines = results.map((r) => {
    const def = byKey.get(r.gameKey)!;
    return `• **${puzzleTitle(def, r.puzzleId)}**: ${r.display}${r.failed ? " (failed)" : ""}`;
  });
  const note = tracked.length > 0 ? "" : "\n_(No games are tracked here yet, so I tried every built-in game.)_";
  return ephemeral(`Here's how I read that:\n${lines.join("\n")}${note}`);
}
