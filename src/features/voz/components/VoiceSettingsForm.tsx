"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { MicIcon } from "@/components/ui/icons";
import { Toast, useToast } from "@/components/ui/Toast";
import { saveVoiceSettings } from "../actions";
import type { VoiceInfo } from "../engine/catalog";
import {
  AI_INSTRUCTIONS_MAX,
  AI_LANGUAGES,
  AI_MODELS,
  AI_VOICES,
  parseVoiceSettings,
  SPEED_MAX,
  SPEED_MIN,
  usesInstructions,
  voiceLanguageLabel,
  VOLUME_MAX,
  VOLUME_MIN,
  type VoiceEngineId,
  type VoiceFieldErrors,
  type VoiceSettingsPublic,
} from "../settings-schema";
import { useVoiceSample } from "../use-voice-sample";
import styles from "./VoiceSettingsForm.module.css";

const SAVE_FAILED = "Não foi possível salvar a configuração.";
const NOT_INSTALLED = "A voz não está instalada neste ambiente.";
const INSTRUCT_HELP = "Só funciona com modelos instruct, como qwen3-tts-instruct-flash-realtime.";
const TEST_MAX = 300;

/** Número digitado em pt-BR: aceita vírgula decimal ("0,5"). Texto que não vira número segue como texto,
 *  para o servidor recusar com a mensagem do campo. */
function numberOrText(text: string): number | string {
  const normalized = text.trim().replace(",", ".");
  const value = Number(normalized);
  return normalized !== "" && Number.isFinite(value) ? value : normalized;
}

export function VoiceSettingsForm({ initial, voices }: { initial: VoiceSettingsPublic; voices: VoiceInfo[] }) {
  const installed = voices.length > 0;
  // A voz salva pode ter sido removida do catálogo: o seletor mostra a primeira instalada.
  const startVoice = voices.some((v) => v.id === initial.voice) ? initial.voice : (voices[0]?.id ?? initial.voice);
  const [engine, setEngine] = useState<VoiceEngineId>(initial.engine);
  const [voice, setVoice] = useState(startVoice);
  const [speed, setSpeed] = useState(String(initial.speed));
  const [volume, setVolume] = useState(String(initial.volume));
  const [aiBaseUrl, setAiBaseUrl] = useState(initial.aiBaseUrl);
  const [aiApiKey, setAiApiKey] = useState("");
  const [keyMask, setKeyMask] = useState(initial.aiHasKey ? initial.aiApiKeyMasked : "");
  const [aiModel, setAiModel] = useState(initial.aiModel);
  const [aiLanguage, setAiLanguage] = useState(initial.aiLanguage);
  const [aiVoice, setAiVoice] = useState(initial.aiVoice);
  const [aiInstructions, setAiInstructions] = useState(initial.aiInstructions);
  const [testText, setTestText] = useState("");
  const [errors, setErrors] = useState<VoiceFieldErrors>({});
  const [busy, setBusy] = useState(false);
  const { toast, show } = useToast();
  const sample = useVoiceSample();

  const ia = engine === "ia";

  function formValues() {
    return {
      engine,
      voice,
      speed: numberOrText(speed),
      volume: numberOrText(volume),
      aiBaseUrl,
      aiApiKey,
      aiModel,
      aiLanguage,
      aiVoice,
      aiInstructions,
    };
  }

  /** Ouve os valores atuais do formulário (ainda não salvos). Campo inválido mostra o erro do campo, sem pedir. */
  function handleSample() {
    const parsed = parseVoiceSettings(formValues());
    if (!parsed.ok) {
      setErrors(parsed.fieldErrors);
      return;
    }
    setErrors({});
    void sample.start({ ...parsed.data, text: testText });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setErrors({});
    try {
      const result = await saveVoiceSettings(formValues());
      if (result.ok) {
        setAiApiKey("");
        // O servidor pode ter mantido a URL salva (Piper com URL nova e chave em branco).
        setAiBaseUrl(result.data.aiBaseUrl);
        setKeyMask(result.data.aiHasKey ? result.data.aiApiKeyMasked : "");
        show("Configuração salva.");
      } else if (result.fieldErrors) {
        setErrors(result.fieldErrors);
      } else {
        show(result.message ?? SAVE_FAILED);
      }
    } catch {
      show(SAVE_FAILED);
    } finally {
      setBusy(false);
    }
  }

  // Sem Piper instalado, só o Piper fica bloqueado: a IA não depende dele.
  const disabled = busy || (!ia && !installed);

  return (
    <section className={styles.panel} aria-labelledby="voice-settings-title">
      <h2 id="voice-settings-title" className={styles.title}>
        Voz
      </h2>
      {!ia && !installed ? (
        <p className={styles.notice} role="status">
          {NOT_INSTALLED}
        </p>
      ) : null}
      <form onSubmit={handleSubmit} noValidate className={styles.form}>
        <fieldset className={styles.engine} disabled={busy}>
          <legend>Motor</legend>
          <label>
            <input type="radio" name="voice-engine" value="piper" checked={!ia} onChange={() => setEngine("piper")} />
            Piper (local)
          </label>
          <label>
            <input type="radio" name="voice-engine" value="ia" checked={ia} onChange={() => setEngine("ia")} />
            IA (nuvem)
          </label>
        </fieldset>

        {ia ? (
          <>
            <Field id="voice-ai-url" label="Gateway base URL" error={errors.aiBaseUrl}>
              <input
                id="voice-ai-url"
                type="url"
                value={aiBaseUrl}
                onChange={(event) => setAiBaseUrl(event.target.value)}
                disabled={disabled}
                autoComplete="off"
                spellCheck={false}
                {...describe("voice-ai-url", errors.aiBaseUrl)}
              />
            </Field>
            <Field id="voice-ai-key" label="Gateway API key" error={errors.aiApiKey}>
              <input
                id="voice-ai-key"
                type="password"
                value={aiApiKey}
                onChange={(event) => setAiApiKey(event.target.value)}
                placeholder={keyMask ? `Chave salva: ${keyMask}` : "Cole a chave"}
                disabled={disabled}
                autoComplete="off"
                {...describe("voice-ai-key", errors.aiApiKey)}
              />
              {keyMask ? <span className={styles.help}>Em branco mantém a chave salva.</span> : null}
            </Field>
            <div className={styles.row}>
              <Field id="voice-ai-model" label="Modelo" error={errors.aiModel}>
                <input
                  id="voice-ai-model"
                  list="voice-ai-models"
                  value={aiModel}
                  onChange={(event) => setAiModel(event.target.value)}
                  disabled={disabled}
                  autoComplete="off"
                  spellCheck={false}
                  {...describe("voice-ai-model", errors.aiModel)}
                />
                <datalist id="voice-ai-models">
                  {AI_MODELS.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
              </Field>
              <Field id="voice-ai-language" label="Idioma" error={errors.aiLanguage}>
                <select
                  id="voice-ai-language"
                  value={aiLanguage}
                  onChange={(event) => setAiLanguage(event.target.value)}
                  disabled={disabled}
                  {...describe("voice-ai-language", errors.aiLanguage)}
                >
                  {AI_LANGUAGES.map((l) => (
                    <option key={l.value} value={l.value}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <Field id="voice-ai-voice" label="Voz" error={errors.aiVoice}>
              <input
                id="voice-ai-voice"
                list="voice-ai-voices"
                value={aiVoice}
                onChange={(event) => setAiVoice(event.target.value)}
                disabled={disabled}
                autoComplete="off"
                spellCheck={false}
                {...describe("voice-ai-voice", errors.aiVoice)}
              />
              <datalist id="voice-ai-voices">
                {AI_VOICES.map((v) => (
                  <option key={v} value={v} />
                ))}
              </datalist>
            </Field>
            <Field id="voice-ai-instructions" label="Comando" error={errors.aiInstructions}>
              <textarea
                id="voice-ai-instructions"
                rows={2}
                maxLength={AI_INSTRUCTIONS_MAX}
                value={aiInstructions}
                onChange={(event) => setAiInstructions(event.target.value)}
                placeholder="Ex.: fale devagar, com tom de professor"
                disabled={disabled}
                {...describe("voice-ai-instructions", errors.aiInstructions)}
              />
              {usesInstructions({ aiBaseUrl, aiModel }) ? null : <span className={styles.help}>{INSTRUCT_HELP}</span>}
            </Field>
          </>
        ) : (
          <Field id="voice-voice" label="Voz" error={errors.voice}>
            <select
              id="voice-voice"
              value={voice}
              onChange={(event) => setVoice(event.target.value)}
              disabled={disabled}
              {...describe("voice-voice", errors.voice)}
            >
              {voices.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
            {installed ? <span className={styles.help}>{voiceLanguageLabel(voice)}</span> : null}
          </Field>
        )}

        <div className={styles.row}>
          <Field id="voice-speed" label="Velocidade" error={errors.speed}>
            <input
              id="voice-speed"
              type="number"
              inputMode="decimal"
              step="0.1"
              min={SPEED_MIN}
              max={SPEED_MAX}
              value={speed}
              onChange={(event) => setSpeed(event.target.value)}
              disabled={disabled}
              {...describe("voice-speed", errors.speed)}
            />
          </Field>
          <Field id="voice-volume" label="Volume" error={errors.volume}>
            <input
              id="voice-volume"
              type="number"
              inputMode="decimal"
              step="0.1"
              min={VOLUME_MIN}
              max={VOLUME_MAX}
              value={volume}
              onChange={(event) => setVolume(event.target.value)}
              disabled={disabled}
              {...describe("voice-volume", errors.volume)}
            />
          </Field>
        </div>

        <Field id="voice-test" label="Teste">
          <textarea
            id="voice-test"
            rows={2}
            maxLength={TEST_MAX}
            value={testText}
            onChange={(event) => setTestText(event.target.value)}
            placeholder="Digite uma frase para ouvir (em branco, usa a frase de amostra)"
            disabled={disabled}
          />
        </Field>

        <div className={styles.actions}>
          <div className={styles.sample}>
            <Button
              variant="secondary"
              type="button"
              icon={<MicIcon />}
              onClick={handleSample}
              disabled={disabled || sample.sampling}
              aria-busy={sample.sampling || undefined}
            >
              {sample.sampling ? "Gerando amostra…" : "Ouvir teste"}
            </Button>
            {sample.error ? (
              <span className={styles.sampleError} role="alert">
                {sample.error}
              </span>
            ) : null}
          </div>
          <Button variant="primary" type="submit" disabled={disabled}>
            Salvar
          </Button>
        </div>
      </form>
      <Toast message={toast?.message ?? ""} visible={toast !== null} />
    </section>
  );
}

/** Atributos de acessibilidade do campo: o erro ligado por aria-describedby. */
function describe(id: string, error: string | undefined) {
  return {
    "aria-invalid": error ? (true as const) : undefined,
    "aria-describedby": error ? `${id}-error` : undefined,
  };
}

type FieldProps = { id: string; label: string; error?: string; children: ReactNode };

function Field({ id, label, error, children }: FieldProps) {
  return (
    <div className={`${styles.field} ${error ? styles.hasError : ""}`}>
      <label htmlFor={id}>{label}</label>
      {children}
      {error ? (
        <span id={`${id}-error`} className={styles.error} role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}
