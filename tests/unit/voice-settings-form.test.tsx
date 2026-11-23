import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/voz/actions", () => ({ saveVoiceSettings: vi.fn() }));

import { saveVoiceSettings } from "@/features/voz/actions";
import { VoiceSettingsForm } from "@/features/voz/components/VoiceSettingsForm";
import { DEFAULT_VOICE_SETTINGS } from "@/features/voz/settings-schema";

const voices = [
  { id: "pt_BR-edresson-low", label: "edresson (baixa)" },
  { id: "pt_BR-faber-medium", label: "faber (média)" },
];
const BASE = { ...DEFAULT_VOICE_SETTINGS, aiApiKeyMasked: "", aiHasKey: false };
const initial = BASE;

beforeEach(() => {
  vi.mocked(saveVoiceSettings).mockReset();
});

describe("VoiceSettingsForm", () => {
  it("mostra a voz salva, o idioma como texto e os números com passo 0,1", () => {
    render(<VoiceSettingsForm initial={{ ...BASE, speed: 1.5, volume: 0.4 }} voices={voices} />);

    expect(screen.getByLabelText("Voz", { selector: "select" })).toHaveValue("pt_BR-faber-medium");
    expect(screen.getByRole("option", { name: "faber (média)" })).toBeInTheDocument();
    expect(screen.getByText("Português (Brasil)")).toBeInTheDocument();
    const speed = screen.getByLabelText("Velocidade");
    expect(speed).toHaveValue(1.5);
    expect(speed).toHaveAttribute("step", "0.1");
    expect(speed).toHaveAttribute("min", "0.5");
    expect(speed).toHaveAttribute("max", "2");
    const volume = screen.getByLabelText("Volume");
    expect(volume).toHaveValue(0.4);
    expect(volume).toHaveAttribute("step", "0.1");
    expect(volume).toHaveAttribute("min", "0.1");
    expect(volume).toHaveAttribute("max", "1");
    expect(screen.getByRole("button", { name: "Salvar" })).toBeEnabled();
  });

  it("salvar chama a ação com a voz e os números digitados", async () => {
    vi.mocked(saveVoiceSettings).mockResolvedValue({ ok: true, data: { ...BASE, voice: "pt_BR-edresson-low", speed: 1.2, volume: 0.5 } });
    render(<VoiceSettingsForm initial={initial} voices={voices} />);

    await userEvent.selectOptions(screen.getByLabelText("Voz", { selector: "select" }), "pt_BR-edresson-low");
    const speed = screen.getByLabelText("Velocidade");
    await userEvent.clear(speed);
    await userEvent.type(speed, "1.2");
    const volume = screen.getByLabelText("Volume");
    await userEvent.clear(volume);
    await userEvent.type(volume, "0.5");
    await userEvent.click(screen.getByRole("button", { name: "Salvar" }));

    await waitFor(() => expect(saveVoiceSettings).toHaveBeenCalledTimes(1));
    expect(saveVoiceSettings).toHaveBeenCalledWith({ ...DEFAULT_VOICE_SETTINGS, aiApiKey: "", voice: "pt_BR-edresson-low", speed: 1.2, volume: 0.5 });
    expect(await screen.findByText("Configuração salva.")).toBeInTheDocument();
  });

  it("mostra o erro de cada campo junto dele", async () => {
    vi.mocked(saveVoiceSettings).mockResolvedValue({
      ok: false,
      fieldErrors: { speed: "Use um valor entre 0,5 e 2,0.", volume: "Use um valor entre 0,1 e 1,0.", voice: "Voz não instalada." },
    });
    render(<VoiceSettingsForm initial={initial} voices={voices} />);

    await userEvent.click(screen.getByRole("button", { name: "Salvar" }));

    expect(await screen.findByText("Use um valor entre 0,5 e 2,0.")).toBeInTheDocument();
    expect(screen.getByText("Use um valor entre 0,1 e 1,0.")).toBeInTheDocument();
    expect(screen.getByText("Voz não instalada.")).toBeInTheDocument();
    expect(screen.getByLabelText("Velocidade")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Volume")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Voz", { selector: "select" })).toHaveAttribute("aria-invalid", "true");
  });

  it("campo vazio ou ilegível vai como texto, para o servidor recusar com a mensagem do campo", async () => {
    vi.mocked(saveVoiceSettings).mockResolvedValue({ ok: false, fieldErrors: { speed: "Use um valor entre 0,5 e 2,0." } });
    render(<VoiceSettingsForm initial={initial} voices={voices} />);

    await userEvent.clear(screen.getByLabelText("Velocidade"));
    await userEvent.click(screen.getByRole("button", { name: "Salvar" }));

    await waitFor(() => expect(saveVoiceSettings).toHaveBeenCalledTimes(1));
    expect(vi.mocked(saveVoiceSettings).mock.calls[0][0]).toEqual({ ...DEFAULT_VOICE_SETTINGS, aiApiKey: "", speed: "" });
    expect(await screen.findByText("Use um valor entre 0,5 e 2,0.")).toBeInTheDocument();
  });

  it("mensagem geral da ação aparece como aviso", async () => {
    vi.mocked(saveVoiceSettings).mockResolvedValue({ ok: false, message: "Sessão expirada, entre novamente." });
    render(<VoiceSettingsForm initial={initial} voices={voices} />);

    await userEvent.click(screen.getByRole("button", { name: "Salvar" }));

    expect(await screen.findByText("Sessão expirada, entre novamente.")).toBeInTheDocument();
  });

  it("falha inesperada da ação mostra a mensagem padrão", async () => {
    vi.mocked(saveVoiceSettings).mockRejectedValue(new Error("rede"));
    render(<VoiceSettingsForm initial={initial} voices={voices} />);

    await userEvent.click(screen.getByRole("button", { name: "Salvar" }));

    expect(await screen.findByText("Não foi possível salvar a configuração.")).toBeInTheDocument();
  });

  it("voz salva que não está mais instalada: o seletor mostra a primeira instalada", () => {
    render(<VoiceSettingsForm initial={{ ...initial, voice: "pt_BR-sumiu-medium" }} voices={voices} />);
    expect(screen.getByLabelText("Voz", { selector: "select" })).toHaveValue("pt_BR-edresson-low");
  });

  it("sem vozes instaladas avisa e desabilita tudo", async () => {
    render(<VoiceSettingsForm initial={initial} voices={[]} />);

    expect(screen.getByText("A voz não está instalada neste ambiente.")).toBeInTheDocument();
    expect(screen.getByLabelText("Voz", { selector: "select" })).toBeDisabled();
    expect(screen.getByLabelText("Velocidade")).toBeDisabled();
    expect(screen.getByLabelText("Volume")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Salvar" })).toBeDisabled();
    expect(saveVoiceSettings).not.toHaveBeenCalled();
  });
});

describe("VoiceSettingsForm: motor IA", () => {
  const IA = { ...BASE, engine: "ia" as const, aiHasKey: true, aiApiKeyMasked: "sk-t…lida" };

  it("com Piper, os campos da IA ficam escondidos; ao escolher IA, aparecem", async () => {
    render(<VoiceSettingsForm initial={BASE} voices={voices} />);
    expect(screen.queryByLabelText("Gateway base URL")).toBeNull();
    await userEvent.click(screen.getByRole("radio", { name: "IA (nuvem)" }));
    for (const label of ["Gateway base URL", "Gateway API key", "Modelo", "Idioma", "Comando"]) {
      expect(screen.getByLabelText(label)).toBeInTheDocument();
    }
    expect(screen.getByLabelText("Voz", { selector: "input" })).toHaveValue("Cherry");
    expect(screen.queryByLabelText("Voz", { selector: "select" })).toBeNull();
    expect(screen.getByLabelText("Idioma")).toHaveValue("Portuguese");
  });

  it("sem Piper instalado, com IA escolhida o Salvar fica habilitado e o aviso some", async () => {
    render(<VoiceSettingsForm initial={BASE} voices={[]} />);
    expect(screen.getByRole("button", { name: "Salvar" })).toBeDisabled();
    await userEvent.click(screen.getByRole("radio", { name: "IA (nuvem)" }));
    expect(screen.getByRole("button", { name: "Salvar" })).toBeEnabled();
    expect(screen.queryByText("A voz não está instalada neste ambiente.")).toBeNull();
  });

  it("a chave nunca vem preenchida: o campo fica vazio e a máscara vai no placeholder", () => {
    render(<VoiceSettingsForm initial={IA} voices={voices} />);
    const key = screen.getByLabelText("Gateway API key");
    expect(key).toHaveValue("");
    expect(key).toHaveAttribute("type", "password");
    expect(key.getAttribute("placeholder")).toContain("sk-t…lida");
  });

  it("salvar manda os campos da IA e a chave digitada; depois limpa o campo da chave", async () => {
    vi.mocked(saveVoiceSettings).mockResolvedValue({ ok: true, data: { ...IA, aiApiKeyMasked: "sk-n…nova" } });
    render(<VoiceSettingsForm initial={IA} voices={voices} />);
    await userEvent.type(screen.getByLabelText("Gateway API key"), "sk-nova-chave-nova");
    const voice = screen.getByLabelText("Voz", { selector: "input" });
    await userEvent.clear(voice);
    await userEvent.type(voice, "Ethan");
    await userEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(saveVoiceSettings).toHaveBeenCalledTimes(1));
    expect(vi.mocked(saveVoiceSettings).mock.calls[0][0]).toMatchObject({
      engine: "ia",
      aiApiKey: "sk-nova-chave-nova",
      aiVoice: "Ethan",
      aiModel: "qwen3-tts-flash-realtime",
    });
    await waitFor(() => expect(screen.getByLabelText("Gateway API key")).toHaveValue(""));
    expect(screen.getByLabelText("Gateway API key").getAttribute("placeholder")).toContain("sk-n…nova");
  });

  it("depois de salvar, o formulário mostra a URL que ficou gravada", async () => {
    vi.mocked(saveVoiceSettings).mockResolvedValue({ ok: true, data: { ...IA, engine: "piper" } });
    render(<VoiceSettingsForm initial={IA} voices={voices} />);
    const url = screen.getByLabelText("Gateway base URL");
    await userEvent.clear(url);
    await userEvent.type(url, "wss://outro.example.com/r");
    await userEvent.click(screen.getByRole("radio", { name: "Piper (local)" }));
    await userEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(saveVoiceSettings).toHaveBeenCalledTimes(1));
    await screen.findByText("Configuração salva.");
    await userEvent.click(screen.getByRole("radio", { name: "IA (nuvem)" }));
    expect(screen.getByLabelText("Gateway base URL")).toHaveValue(IA.aiBaseUrl);
  });

  it("a ajuda do instruct aparece só para modelos que não aceitam o Comando", async () => {
    render(<VoiceSettingsForm initial={IA} voices={voices} />);
    const help = "Só funciona com modelos instruct, como qwen3-tts-instruct-flash-realtime.";
    expect(screen.getByText(help)).toBeInTheDocument();
    const model = screen.getByLabelText("Modelo");
    await userEvent.clear(model);
    await userEvent.type(model, "qwen3-tts-instruct-flash-realtime");
    expect(screen.queryByText(help)).toBeNull();
  });

  it("com URL /inference, a ajuda do instruct some", () => {
    render(<VoiceSettingsForm initial={{ ...IA, aiBaseUrl: "wss://ws-abc.ap-southeast-1.maas.aliyuncs.com/api-ws/v1/inference", aiModel: "qwen-audio-3.1-tts-flash" }} voices={voices} />);
    expect(screen.queryByText("Só funciona com modelos instruct, como qwen3-tts-instruct-flash-realtime.")).toBeNull();
  });

  it("erros dos campos da IA aparecem junto deles", async () => {
    vi.mocked(saveVoiceSettings).mockResolvedValue({ ok: false, fieldErrors: { aiApiKey: "Informe a chave da API." } });
    render(<VoiceSettingsForm initial={{ ...IA, aiHasKey: false, aiApiKeyMasked: "" }} voices={voices} />);
    await userEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(await screen.findByText("Informe a chave da API.")).toBeInTheDocument();
    expect(screen.getByLabelText("Gateway API key")).toHaveAttribute("aria-invalid", "true");
  });

  it("Ouvir teste manda o texto digitado e a chave em branco", async () => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response("x", { status: 500 })));
    vi.stubGlobal("fetch", fetchMock);
    try {
      render(<VoiceSettingsForm initial={IA} voices={voices} />);
      await userEvent.type(screen.getByLabelText("Teste"), "Olá");
      await userEvent.click(screen.getByRole("button", { name: "Ouvir teste" }));
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe("/api/voz/amostra");
      expect(JSON.parse(String(init.body))).toMatchObject({ engine: "ia", aiApiKey: "", text: "Olá" });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
