"use server";

import { revalidatePath } from "next/cache";
import { authActionMessage } from "@/lib/auth-response";
import { assertSuperuser, getCurrentUserId } from "@/lib/current-user";
import { db } from "@/lib/db";
import { clearAudioCache } from "./cache";
import { isInstalledVoice } from "./engine/catalog";
import { checkVoiceGatewayUrl } from "./engine/qwen-socket";
import { discardAllJobs } from "./jobs";
import { rowToPublic } from "./queries";
import {
  MSG_AI_KEY_FOR_NEW_URL,
  MSG_AI_KEY_REQUIRED,
  MSG_VOICE_NOT_INSTALLED,
  parseVoiceSettings,
  pickVoiceSettings,
  type VoiceFieldErrors,
  type VoiceSettingsPublic,
} from "./settings-schema";

export type SaveVoiceSettingsResult =
  | { ok: true; data: VoiceSettingsPublic }
  | { ok: false; fieldErrors?: VoiceFieldErrors; message?: string };

const SAVE_FAILED = { ok: false, message: "Não foi possível salvar a configuração." } as const;

/**
 * Salva a configuração de voz do usuário atual. Com Piper, a voz precisa estar instalada (catálogo). Com IA, a
 * URL passa pela política de destino e é preciso ter chave (digitada ou salva). `aiApiKey` vazio mantém a chave
 * salva, mas só se a URL não mudou (a chave de uma região não vale na outra).
 */
export async function saveVoiceSettings(input: unknown): Promise<SaveVoiceSettingsResult> {
  const parsed = parseVoiceSettings(input);
  if (!parsed.ok) return { ok: false, fieldErrors: parsed.fieldErrors };
  const { aiApiKey, ...settings } = parsed.data;

  try {
    const userId = await getCurrentUserId();
    if (settings.engine === "piper" && !(await isInstalledVoice(settings.voice))) {
      return { ok: false, fieldErrors: { voice: MSG_VOICE_NOT_INSTALLED } };
    }
    const saved = await db.voiceSettings.findUnique({ where: { userId } });
    const savedKey = saved?.aiApiKey ?? "";
    if (aiApiKey === "" && savedKey !== "" && saved && saved.aiBaseUrl !== settings.aiBaseUrl) {
      // A chave salva só vale para a URL salva. Com IA, o usuário precisa digitar a chave de novo; com Piper
      // (campos da IA escondidos, sem onde mostrar o erro), a URL nova é descartada e a salva continua.
      if (settings.engine === "ia") return { ok: false, fieldErrors: { aiApiKey: MSG_AI_KEY_FOR_NEW_URL } };
      settings.aiBaseUrl = saved.aiBaseUrl;
    }
    if (settings.engine === "ia") {
      const urlProblem = checkVoiceGatewayUrl(settings.aiBaseUrl);
      if (urlProblem) return { ok: false, fieldErrors: { aiBaseUrl: urlProblem } };
      if (aiApiKey === "" && savedKey === "") return { ok: false, fieldErrors: { aiApiKey: MSG_AI_KEY_REQUIRED } };
    }
    const data = pickVoiceSettings(settings);
    const row = await db.voiceSettings.upsert({
      where: { userId },
      update: { ...data, ...(aiApiKey !== "" ? { aiApiKey } : {}) },
      create: { userId, ...data, aiApiKey },
    });
    revalidatePath("/configuracao");
    return { ok: true, data: rowToPublic(row) };
  } catch (error) {
    const message = authActionMessage(error);
    return message ? { ok: false, message } : SAVE_FAILED;
  }
}

export type ClearAudiosResult =
  | { ok: true; data: { files: number; bytes: number } }
  | { ok: false; message: string };

const CLEAR_FAILED = { ok: false, message: "Não foi possível limpar os áudios." } as const;

/**
 * Só o superusuário: apaga todos os MP3 do cache em disco e descarta as tarefas de voz de todos os usuários
 * (as ativas são canceladas). Não mexe no Piper, nas vozes nem nos Estudos.
 */
export async function clearAudios(): Promise<ClearAudiosResult> {
  try {
    await assertSuperuser();
    discardAllJobs();
    return { ok: true, data: await clearAudioCache() };
  } catch (error) {
    const message = authActionMessage(error);
    return message ? { ok: false, message } : CLEAR_FAILED;
  }
}
