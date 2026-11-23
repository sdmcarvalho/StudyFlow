"use client";

import type { DraggableAttributes, DraggableSyntheticListeners } from "@dnd-kit/core";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ClipboardEvent,
  type CSSProperties,
  type DragEvent,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { CardIcon, PlusIcon, TrashIcon } from "@/components/ui/icons";
import { formatDateTimeBR } from "@/lib/dates";
import { MAX_CELL_CHARS, type Cell as CellData } from "../../content-schema";
import type { EditorMode } from "../editor-mode";
import { imageMarkdown } from "../markdown-format";
import { applyEditToTextarea } from "../textarea-edit";
import { uploadImage } from "../upload";
import { MarkdownView, type ImageRange } from "./MarkdownView";
import { ArrowDownIcon, ArrowUpIcon, DownloadIcon, DragHandleIcon, PauseIcon, PinIcon, PlayIcon } from "./toolbar-icons";
import styles from "./Cell.module.css";

/** Áudio da narração da célula, já com as URLs montadas pelo editor. */
export type CellAudioView = {
  /** URL para tocar (com `?v=<geradoEm>`, para não tocar a versão antiga do cache do navegador). */
  url: string;
  downloadUrl: string;
  fileName: string;
  /** O texto falado mudou depois da narração. */
  stale: boolean;
};

const MSG_AUDIO_STALE = "O texto mudou depois da narração. Narre de novo para atualizar.";
/** Evento do documento disparado quando uma célula começa a tocar: as outras pausam. */
const NARRATION_PLAY_EVENT = "studyflow:narration-play";

const MSG_AUDIO_PLAY_FAILED = "Não foi possível tocar a narração. Narre de novo.";

type NarrationControlsProps = { cellId: string; audio: CellAudioView; onError?: (message: string) => void };

/** ▶/⏸ e ⬇ da narração. Um `Audio` só desta célula, criado no primeiro clique; o ícone segue os eventos do
 *  próprio elemento (play, pause, ended, error), então uma pausa pela tecla de mídia também atualiza. */
function NarrationControls({ cellId, audio, onError }: NarrationControlsProps) {
  const [playing, setPlaying] = useState(false);
  const elementRef = useRef<HTMLAudioElement | null>(null);
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  // Trocou a URL (narrou de novo): o elemento antigo é descartado.
  useEffect(() => {
    return () => {
      elementRef.current?.pause();
      elementRef.current = null;
      setPlaying(false);
    };
  }, [audio.url]);

  useEffect(() => {
    function onOtherPlay(event: Event) {
      if ((event as CustomEvent<string>).detail === cellId) return;
      elementRef.current?.pause();
      setPlaying(false);
    }
    document.addEventListener(NARRATION_PLAY_EVENT, onOtherPlay);
    return () => document.removeEventListener(NARRATION_PLAY_EVENT, onOtherPlay);
  }, [cellId]);

  function toggle() {
    if (playing) {
      elementRef.current?.pause();
      return;
    }
    let element = elementRef.current;
    if (!element) {
      element = new Audio(audio.url);
      element.addEventListener("play", () => setPlaying(true));
      element.addEventListener("pause", () => setPlaying(false));
      element.addEventListener("ended", () => setPlaying(false));
      element.addEventListener("error", () => {
        setPlaying(false);
        onErrorRef.current?.(MSG_AUDIO_PLAY_FAILED);
      });
      elementRef.current = element;
    }
    document.dispatchEvent(new CustomEvent(NARRATION_PLAY_EVENT, { detail: cellId }));
    element.play().catch(() => {
      setPlaying(false);
      onErrorRef.current?.(MSG_AUDIO_PLAY_FAILED);
    });
  }

  const stale = audio.stale ? "" : undefined;
  return (
    <>
      <button
        type="button"
        className={styles.audioButton}
        aria-label={playing ? "Pausar narração" : "Ouvir narração"}
        title={audio.stale ? MSG_AUDIO_STALE : playing ? "Pausar narração" : "Ouvir narração"}
        data-stale={stale}
        onClick={toggle}
      >
        {playing ? <PauseIcon /> : <PlayIcon />}
      </button>
      <a
        className={styles.audioButton}
        href={audio.downloadUrl}
        download={audio.fileName}
        aria-label="Baixar MP3"
        title={audio.stale ? MSG_AUDIO_STALE : "Baixar MP3"}
        data-stale={stale}
      >
        <DownloadIcon />
      </a>
      <span className={styles.audioSeparator} aria-hidden="true">
        |
      </span>
    </>
  );
}

/** O que o `CellList` passa quando a célula está dentro do contexto de arrastar. */
export type CellDrag = {
  setNodeRef: (element: HTMLElement | null) => void;
  setActivatorNodeRef: (element: HTMLElement | null) => void;
  attributes: DraggableAttributes;
  listeners: DraggableSyntheticListeners;
  style?: CSSProperties;
  isDragging: boolean;
};

export type CellProps = {
  cell: CellData;
  index: number;
  total: number;
  mode: EditorMode;
  editing: boolean;
  studyId: string;
  onEdit: (id: string) => void;
  onStopEditing: () => void;
  onChange: (id: string, texto: string) => void;
  onAddBelow: (id: string) => void;
  onDelete: (id: string) => void;
  /** Falso no limite de células: o "+" fica desabilitado. */
  canAddBelow?: boolean;
  onResizeImage?: (id: string, range: ImageRange, width: number) => void;
  registerTextarea: (id: string, element: HTMLTextAreaElement | null) => void;
  /** A textarea desta célula ganhou foco (a barra age sobre a última célula focada). */
  onFocusCell?: (id: string) => void;
  /** Colar ou soltar uma imagem falhou no envio (o editor mostra o toast). */
  onImageError?: (message: string) => void;
  /** Liga/desliga o marcador de célula importante. */
  onTogglePin?: (id: string) => void;
  /** Foca a célula fixada anterior (`-1`) ou seguinte (`1`); sem ela, nada muda. */
  onNavigatePinned?: (id: string, direction: -1 | 1) => void;
  cardCount?: number;
  onOpenCards?: (id: string) => void;
  /** Rola até esta célula, foca e destaca (link vindo do calendário). */
  focusOnMount?: boolean;
  /** Narração guardada desta célula: mostra ouvir e baixar antes das datas. */
  audio?: CellAudioView;
  /** Tocar a narração falhou (o editor mostra o toast). */
  onAudioError?: (message: string) => void;
  drag?: CellDrag;
};

/** Arquivos de imagem de um colar/soltar; o servidor valida o conteúdo de verdade. */
function imageFiles(data: DataTransfer | null): File[] {
  if (!data?.files) return [];
  return Array.from(data.files).filter((file) => file.type.startsWith("image/"));
}

function hasFiles(data: DataTransfer | null): boolean {
  return Array.from(data?.types ?? []).includes("Files");
}

export function Cell({
  cell,
  index,
  total,
  mode,
  editing,
  studyId,
  onEdit,
  onStopEditing,
  onChange,
  onAddBelow,
  onDelete,
  canAddBelow = true,
  onResizeImage,
  registerTextarea,
  onFocusCell,
  onImageError,
  onTogglePin,
  onNavigatePinned,
  cardCount = 0,
  onOpenCards,
  focusOnMount = false,
  audio,
  onAudioError,
  drag,
}: CellProps) {
  const { id, texto } = cell;
  const hintId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const viewRef = useRef<HTMLDivElement | null>(null);
  const restoreFocusRef = useRef(false);
  const textoRef = useRef(texto);
  const [arrived, setArrived] = useState(focusOnMount);

  useEffect(() => {
    textoRef.current = texto;
  });

  const readOnly = mode === "preview";
  const showEditor = mode === "split" || (mode === "default" && editing);
  const number = index + 1;

  const setNodeRef = drag?.setNodeRef;
  const setContainerRef = useCallback(
    (element: HTMLDivElement | null) => {
      containerRef.current = element;
      setNodeRef?.(element);
    },
    [setNodeRef],
  );

  const setTextareaRef = useCallback(
    (element: HTMLTextAreaElement | null) => {
      textareaRef.current = element;
      registerTextarea(id, element);
    },
    [id, registerTextarea],
  );

  // Ao entrar em edição, o foco vai para o texto com o cursor no fim.
  useEffect(() => {
    const textarea = textareaRef.current;
    // Já focada (o usuário clicou nela): mantém o cursor onde ele clicou.
    if (!editing || !textarea || document.activeElement === textarea) return;
    textarea.focus();
    const end = textarea.value.length;
    textarea.setSelectionRange(end, end);
  }, [editing]);

  // Saiu da edição pelo Esc: o foco volta para a célula renderizada.
  useEffect(() => {
    if (editing || !restoreFocusRef.current) return;
    restoreFocusRef.current = false;
    viewRef.current?.focus();
  }, [editing]);

  // Link vindo do calendário: rola até a célula, foca e a destaca por alguns instantes.
  useEffect(() => {
    if (!focusOnMount) return;
    containerRef.current?.scrollIntoView?.({ block: "center" });
    (textareaRef.current ?? viewRef.current)?.focus({ preventScroll: true });
    const timer = setTimeout(() => setArrived(false), 2500);
    return () => clearTimeout(timer);
  }, [focusOnMount]);

  const handleResize = useCallback(
    (range: ImageRange, width: number) => onResizeImage?.(id, range, width),
    [id, onResizeImage],
  );
  const resize = onResizeImage && !readOnly ? handleResize : undefined;

  function handleBlur(event: FocusEvent<HTMLDivElement>) {
    if (mode !== "default" || !editing) return;
    const next = event.relatedTarget as HTMLElement | null;
    if (next && (containerRef.current?.contains(next) || next.closest("[data-keep-editing]"))) return;
    // Trocar de janela tira o foco sem "clicar fora": a edição continua.
    if (!next && typeof document.hasFocus === "function" && !document.hasFocus()) return;
    onStopEditing();
  }

  function handleTextareaKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      restoreFocusRef.current = mode === "default";
      onStopEditing();
    }
  }

  /** Envia cada imagem e insere `![alt](imagens/…)` no cursor (ou no lugar da seleção). */
  async function insertImages(files: File[]) {
    for (const file of files) {
      const result = await uploadImage(studyId, file);
      if (!result.ok) {
        onImageError?.(result.message);
        continue;
      }
      const markdown = imageMarkdown(result.alt, result.path);
      const textarea = textareaRef.current;
      if (textarea && textarea.isConnected) {
        const { value, selectionStart, selectionEnd } = textarea;
        const caret = selectionStart + markdown.length;
        applyEditToTextarea(
          textarea,
          { text: value.slice(0, selectionStart) + markdown + value.slice(selectionEnd), selStart: caret, selEnd: caret },
          (next) => onChange(id, next),
        );
      } else {
        // A edição terminou durante o envio: a imagem entra no fim da célula.
        const current = textoRef.current;
        onChange(id, current === "" ? markdown : `${current}\n\n${markdown}`);
      }
    }
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const files = imageFiles(event.clipboardData);
    if (files.length === 0) return;
    event.preventDefault();
    void insertImages(files);
  }

  function handleDragOver(event: DragEvent<HTMLTextAreaElement>) {
    if (!hasFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }

  function handleDrop(event: DragEvent<HTMLTextAreaElement>) {
    if (!hasFiles(event.dataTransfer)) return;
    // Arquivo solto sem tratamento faria o navegador abrir o arquivo no lugar do editor.
    event.preventDefault();
    const files = imageFiles(event.dataTransfer);
    if (files.length > 0) void insertImages(files);
  }

  function handleViewClick(event: MouseEvent<HTMLDivElement>) {
    // Links do conteúdo continuam funcionando como links.
    if ((event.target as HTMLElement).closest("a")) return;
    if (window.getSelection()?.toString()) return;
    onEdit(id);
  }

  function handleViewKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onEdit(id);
    }
  }

  const classes = [
    styles.cell,
    readOnly ? styles.readOnly : "",
    showEditor ? styles.editing : "",
    drag?.isDragging ? styles.dragging : "",
    arrived ? styles.arrived : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      ref={setContainerRef}
      role="group"
      aria-label={`Célula ${number} de ${total}`}
      // O editor usa o id para saber se um clique caiu dentro da célula em edição.
      data-cell-id={id}
      className={classes}
      style={drag?.style}
      // Clicar numa área sem foco dentro da célula mantém o foco nela (não conta como "clicar fora").
      tabIndex={-1}
      onBlur={handleBlur}
      onFocusCapture={() => onFocusCell?.(id)}
      onMouseUp={() => onFocusCell?.(id)}
    >
      {readOnly ? null : (
        <div className={styles.controls}>
          <button
            ref={drag?.setActivatorNodeRef}
            type="button"
            className={`${styles.control} ${styles.handle}`}
            title="Arrastar célula"
            {...drag?.attributes}
            {...drag?.listeners}
            aria-label="Arrastar célula"
          >
            <DragHandleIcon />
          </button>
          <button
            type="button"
            className={`${styles.control} ${styles.trash}`}
            title="Excluir célula"
            aria-label="Excluir célula"
            onClick={() => onDelete(id)}
          >
            <TrashIcon />
          </button>
          {/* Só mostra a posição (o grupo já anuncia "Célula N de M" ao leitor de tela). */}
          <span className={styles.number} aria-hidden="true">
            {number}
          </span>
          <button
            type="button"
            className={`${styles.control} ${styles.pin}`}
            title={cell.fixada ? "Desafixar célula" : "Fixar célula"}
            aria-label="Fixar célula"
            aria-pressed={cell.fixada === true}
            onClick={() => onTogglePin?.(id)}
          >
            <PinIcon />
          </button>
          <button
            type="button"
            className={styles.control}
            title="Célula fixada anterior"
            aria-label="Ir para a célula fixada anterior"
            onClick={() => onNavigatePinned?.(id, -1)}
          >
            <ArrowUpIcon />
          </button>
          <button
            type="button"
            className={styles.control}
            title="Próxima célula fixada"
            aria-label="Ir para a próxima célula fixada"
            onClick={() => onNavigatePinned?.(id, 1)}
          >
            <ArrowDownIcon />
          </button>
        </div>
      )}

      <div className={styles.body}>
        {cell.criadaEm || cell.alteradaEm || audio ? (
          <p className={styles.dates}>
            {audio ? <NarrationControls cellId={id} audio={audio} onError={onAudioError} /> : null}
            {cell.criadaEm ? <span>Criada em {formatDateTimeBR(cell.criadaEm)}</span> : null}
            {cell.alteradaEm ? <span>Alterada em {formatDateTimeBR(cell.alteradaEm)}</span> : null}
          </p>
        ) : null}

        {showEditor ? (
          <div className={styles.split}>
            <textarea
              ref={setTextareaRef}
              className={styles.textarea}
              aria-label={`Markdown da célula ${number}`}
              spellCheck
              maxLength={MAX_CELL_CHARS}
              value={texto}
              onChange={(event) => onChange(id, event.target.value)}
              onKeyDown={handleTextareaKeyDown}
              onFocus={() => onFocusCell?.(id)}
              onPaste={handlePaste}
              onDragOver={handleDragOver}
              onDrop={handleDrop}
            />
            <div className={styles.live}>
              <MarkdownView texto={texto} studyId={studyId} onResizeImage={resize} />
            </div>
          </div>
        ) : readOnly ? (
          <div className={styles.rendered}>
            <MarkdownView texto={texto} studyId={studyId} />
          </div>
        ) : (
          // Região focável comum (não um botão): o leitor de tela continua lendo títulos,
          // listas, links e imagens do conteúdo; a dica vai na descrição.
          <div
            ref={viewRef}
            tabIndex={0}
            aria-describedby={hintId}
            className={`${styles.rendered} ${styles.clickable}`}
            onClick={handleViewClick}
            onKeyDown={handleViewKeyDown}
          >
            {texto.trim() === "" ? (
              <p className={styles.empty}>Célula vazia. Clique para editar.</p>
            ) : (
              <MarkdownView texto={texto} studyId={studyId} onResizeImage={resize} />
            )}
            <span id={hintId} className={styles.srOnly}>
              Pressione Enter para editar
            </span>
          </div>
        )}

        {cardCount > 0 && onOpenCards && (
          <button
            type="button"
            className={`${styles.control} ${styles.cardBadge}`}
            title={`${cardCount} card${cardCount === 1 ? "" : "s"} desta célula`}
            aria-label={`${cardCount} card${cardCount === 1 ? "" : "s"} desta célula`}
            onClick={(e) => { e.stopPropagation(); onOpenCards(id); }}
          >
            <CardIcon /> <span>{cardCount}</span>
          </button>
        )}

        {readOnly ? null : (
          <button
            type="button"
            className={styles.add}
            title="Adicionar célula abaixo"
            aria-label="Adicionar célula abaixo"
            disabled={!canAddBelow}
            onClick={() => onAddBelow(id)}
          >
            <PlusIcon />
          </button>
        )}
      </div>
    </div>
  );
}
