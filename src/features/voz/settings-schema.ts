// Configuração de voz por usuário: tipos, padrões e validação. Sem acesso a banco nem a arquivos, para o
// formulário (cliente) e o servidor usarem as mesmas regras. Os arquivos "use server" só exportam funções
// assíncronas, por isso tipos e constantes ficam aqui.

export type VoiceEngineId = "piper" | "ia";

/** Configuração de voz SEM a chave da IA: é este tipo que circula pelas tarefas, pelo cache e pelo motor. */
export type VoiceSettings = {
  engine: VoiceEngineId;
  /** Voz do Piper. */
  voice: string;
  speed: number;
  volume: number;
  aiBaseUrl: string;
  aiModel: string;
  aiLanguage: string;
  aiVoice: string;
  aiInstructions: string;
};

/** O que o formulário manda: `aiApiKey` vazio mantém a chave salva. */
export type VoiceSettingsInput = VoiceSettings & { aiApiKey: string };

/** O que o navegador recebe: a chave só mascarada. */
export type VoiceSettingsPublic = VoiceSettings & { aiApiKeyMasked: string; aiHasKey: boolean };

export type VoiceFieldErrors = Partial<Record<keyof VoiceSettingsInput, string>>;

export const DEFAULT_VOICE: string = "pt_BR-faber-medium";
export const DEFAULT_AI_BASE_URL = "wss://dashscope-intl.aliyuncs.com/api-ws/v1/realtime";
export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  engine: "piper",
  voice: DEFAULT_VOICE,
  speed: 1,
  volume: 1,
  aiBaseUrl: DEFAULT_AI_BASE_URL,
  aiModel: "qwen3-tts-flash-realtime",
  aiLanguage: "Portuguese",
  aiVoice: "Cherry",
  aiInstructions: "",
};

export const SPEED_MIN = 0.5;
export const SPEED_MAX = 2;
export const VOLUME_MIN = 0.1;
export const VOLUME_MAX = 1;
export const AI_INSTRUCTIONS_MAX = 500;

/** Valores de `language_type` do Qwen3-TTS. Não existe pt-BR: o português é "Portuguese". */
export const AI_LANGUAGES: { value: string; label: string }[] = [
  { value: "Portuguese", label: "Português" },
  { value: "English", label: "Inglês" },
  { value: "Spanish", label: "Espanhol" },
  { value: "French", label: "Francês" },
  { value: "German", label: "Alemão" },
  { value: "Italian", label: "Italiano" },
  { value: "Russian", label: "Russo" },
  { value: "Japanese", label: "Japonês" },
  { value: "Korean", label: "Coreano" },
  { value: "Chinese", label: "Chinês" },
  { value: "Auto", label: "Automático" },
];

/** Sugestões de modelo. Os do protocolo /realtime terminam em "-realtime"; os qwen-audio usam o /inference. */
export const AI_MODELS = [
  "qwen3-tts-flash-realtime",
  "qwen3-tts-instruct-flash-realtime",
  "qwen-audio-3.1-tts-flash",
  "qwen-audio-3.0-tts-plus",
];

/** Sugestões de voz. As do qwen-audio-3.1 com português vêm primeiro (aurora_pt_br é português do Brasil). */
export const AI_VOICES = [
  "qwen-audio-3.1-tts-flash-aurora_pt_br",
  "qwen-audio-3.1-tts-flash-farol_pt",
  "longanlingxin_v3.1",
  "longanhuan_v3.1",
  "longanfengyue_v3.1",
  "Cherry", "Serena", "Ethan", "Chelsie", "Momo", "Vivian", "Moon", "Maia", "Kai", "Bella",
  "Jennifer", "Ryan", "Katerina", "Aiden", "Mia", "Andre", "Emilien", "Elias", "Neil",
];

/** `language_hints` do protocolo /inference para o Idioma escolhido (Automático: sem dica). */
const LANGUAGE_HINTS: Record<string, string> = {
  Portuguese: "pt",
  English: "en",
  Spanish: "es",
  French: "fr",
  German: "de",
  Italian: "it",
  Russian: "ru",
  Japanese: "ja",
  Korean: "ko",
  Chinese: "zh",
};

export function aiLanguageHint(language: string): string | null {
  return LANGUAGE_HINTS[language] ?? null;
}

/** No /realtime, só os modelos "instruct" aceitam o Comando (`instructions`). */
export function supportsInstructions(model: string): boolean {
  return model.includes("instruct");
}

export type AiProtocol = "realtime" | "inference";

/** Protocolo pela URL: caminho terminado em "/inference" (Qwen-Audio-TTS, CosyVoice) ou o /realtime (Qwen3-TTS). */
export function aiProtocol(url: string): AiProtocol {
  try {
    return new URL(url).pathname.replace(/\/+$/, "").endsWith("/inference") ? "inference" : "realtime";
  } catch {
    return "realtime";
  }
}

/** O Comando é enviado: no /inference (campo `instruction`) e nos modelos instruct do /realtime. */
export function usesInstructions(settings: Pick<VoiceSettings, "aiBaseUrl" | "aiModel">): boolean {
  return aiProtocol(settings.aiBaseUrl) === "inference" || supportsInstructions(settings.aiModel);
}

export const MSG_VOICE_REQUIRED = "Escolha uma voz.";
export const MSG_VOICE_NOT_INSTALLED = "Voz não instalada.";
export const MSG_AI_KEY_REQUIRED = "Informe a chave da API.";
export const MSG_AI_KEY_FOR_NEW_URL = "Digite a chave de novo para usar outra URL.";
export const MSG_AI_URL_INVALID = "Use uma URL wss válida para a voz.";
const MSG_SPEED = "Use um valor entre 0,5 e 2,0.";
const MSG_VOLUME = "Use um valor entre 0,1 e 1,0.";
const MSG_ENGINE = "Escolha um motor.";
const MSG_AI_MODEL = "Escolha um modelo válido.";
const MSG_AI_VOICE = "Escolha uma voz válida.";
const MSG_AI_LANGUAGE = "Escolha um idioma da lista.";
const MSG_AI_INSTRUCTIONS = `Use no máximo ${AI_INSTRUCTIONS_MAX} caracteres.`;

const AI_MODEL_PATTERN = /^[A-Za-z0-9._-]{1,80}$/;
const AI_VOICE_PATTERN = /^[A-Za-z0-9._-]{1,80}$/;

export type ParseVoiceSettingsResult =
  | { ok: true; data: VoiceSettingsInput }
  | { ok: false; fieldErrors: VoiceFieldErrors };

function inRange(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

/** URL wss/ws que o `URL` entende (só a sintaxe; a política de destino fica no servidor). */
function isWsUrl(text: string): boolean {
  try {
    const url = new URL(text);
    return (url.protocol === "wss:" || url.protocol === "ws:") && url.hostname !== "";
  } catch {
    return false;
  }
}

/** Texto do campo, sem espaços nas pontas; ausente vira o padrão. */
function text(source: Record<string, unknown>, key: keyof VoiceSettingsInput, fallback: string): string {
  const value = source[key];
  return typeof value === "string" ? value.trim() : fallback;
}

/** Valida a entrada da configuração. Só diz se a voz do Piper é um texto não vazio; se ela está instalada é
 *  assunto do catálogo (servidor). Números precisam ser `number` finitos: "1" (texto) é recusado. Os campos da
 *  IA só são validados com `engine === "ia"`; ausentes, ganham os padrões. A chave nunca é validada aqui além de
 *  ser texto: vazia significa "manter a salva". */
export function parseVoiceSettings(input: unknown): ParseVoiceSettingsResult {
  const source: Record<string, unknown> =
    typeof input === "object" && input !== null && !Array.isArray(input) ? (input as Record<string, unknown>) : {};

  const fieldErrors: VoiceFieldErrors = {};
  const engineRaw = source.engine === undefined ? "piper" : source.engine;
  const engine = engineRaw === "piper" || engineRaw === "ia" ? engineRaw : null;
  if (engine === null) fieldErrors.engine = MSG_ENGINE;

  const voice = typeof source.voice === "string" ? source.voice.trim() : "";
  if (voice === "") fieldErrors.voice = MSG_VOICE_REQUIRED;
  if (!inRange(source.speed, SPEED_MIN, SPEED_MAX)) fieldErrors.speed = MSG_SPEED;
  if (!inRange(source.volume, VOLUME_MIN, VOLUME_MAX)) fieldErrors.volume = MSG_VOLUME;

  const d = DEFAULT_VOICE_SETTINGS;
  const aiBaseUrl = text(source, "aiBaseUrl", d.aiBaseUrl).replace(/\/+$/, "");
  const aiModel = text(source, "aiModel", d.aiModel);
  const aiLanguage = text(source, "aiLanguage", d.aiLanguage);
  const aiVoice = text(source, "aiVoice", d.aiVoice);
  const aiInstructions = text(source, "aiInstructions", d.aiInstructions);
  const aiApiKey = text(source, "aiApiKey", "");

  if (engine === "ia") {
    if (!isWsUrl(aiBaseUrl)) fieldErrors.aiBaseUrl = MSG_AI_URL_INVALID;
    if (!AI_MODEL_PATTERN.test(aiModel)) fieldErrors.aiModel = MSG_AI_MODEL;
    if (!AI_VOICE_PATTERN.test(aiVoice)) fieldErrors.aiVoice = MSG_AI_VOICE;
    if (!AI_LANGUAGES.some((l) => l.value === aiLanguage)) fieldErrors.aiLanguage = MSG_AI_LANGUAGE;
    if (aiInstructions.length > AI_INSTRUCTIONS_MAX) fieldErrors.aiInstructions = MSG_AI_INSTRUCTIONS;
  }

  if (Object.keys(fieldErrors).length > 0) return { ok: false, fieldErrors };
  return {
    ok: true,
    data: {
      engine: engine as VoiceEngineId,
      voice,
      speed: source.speed as number,
      volume: source.volume as number,
      aiBaseUrl,
      aiModel,
      aiLanguage,
      aiVoice,
      aiInstructions,
      aiApiKey,
    },
  };
}

/** Só os campos de `VoiceSettings` (tira a chave e qualquer extra). */
export function pickVoiceSettings(source: VoiceSettings): VoiceSettings {
  const { engine, voice, speed, volume, aiBaseUrl, aiModel, aiLanguage, aiVoice, aiInstructions } = source;
  return { engine, voice, speed, volume, aiBaseUrl, aiModel, aiLanguage, aiVoice, aiInstructions };
}

const LANGUAGES: Record<string, string> = {
  pt_BR: "Português (Brasil)",
  pt_PT: "Português (Portugal)",
  en_US: "Inglês (Estados Unidos)",
  en_GB: "Inglês (Reino Unido)",
  es_ES: "Espanhol (Espanha)",
  es_MX: "Espanhol (México)",
};

/** Idioma da voz, só para exibir ("pt_BR-faber-medium" → "Português (Brasil)"). */
export function voiceLanguageLabel(voiceId: string): string {
  const separator = voiceId.indexOf("-");
  if (separator <= 0) return "Idioma desconhecido";
  const code = voiceId.slice(0, separator);
  return LANGUAGES[code] ?? code;
}
