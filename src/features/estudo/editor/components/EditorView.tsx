"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Toast, useToast } from "@/components/ui/Toast";
import { summarizeText } from "@/features/ai/actions";
import { speechHash } from "@/features/voz/narration-hash";
import { toSpeakable } from "@/features/voz/speakable";
import { CardFormModal } from "@/features/cards/components/CardFormModal";
import { CellCardsModal } from "@/features/cards/components/CellCardsModal";
import type { CardRow } from "@/features/cards/types";
import { captureCardSource } from "../card-source";
import { CONTENT_LIMIT_MESSAGE, MAX_CELLS, type Cell } from "../../content-schema";
import { flavorOf, normalizeFolderPath } from "../../folder-path";
import type { EditorMode } from "../editor-mode";
import { applyFormat, type FormatAction } from "../markdown-format";
import { cellAudioUrls, fetchCellAudios, narrateCell, type CellAudioMeta } from "../narration";
import { applyEditToTextarea } from "../textarea-edit";
import { useUnsavedGuard } from "../unsaved-guard";
import { useEditorDocument } from "../use-editor-document";
import type { CellAudioView } from "./Cell";
import { CellList } from "./CellList";
import { EmojiDialog } from "./EmojiDialog";
import { ImageDialog } from "./ImageDialog";
import { Toolbar } from "./Toolbar";
import { UnsavedDialog } from "./UnsavedDialog";
import styles from "./EditorView.module.css";

/** Por que a pasta não serve para imagens e áudios neste servidor (`null` = serve). */
function folderProblem(pasta: string, deOutroSistema: boolean, uso: "usar imagens" | "narrar"): string | null {
  if (!normalizeFolderPath(pasta).ok) {
    return uso === "narrar" ? "Defina uma pasta válida para guardar áudios" : "Defina uma pasta válida para usar imagens";
  }
  if (!deOutroSistema) return null;
  const [dela, daqui] = flavorOf(pasta) === "posix" ? ["Linux", "Windows"] : ["Windows", "Linux"];
  return `A pasta deste Estudo é um caminho do ${dela}, e este servidor roda no ${daqui}. Troque a pasta do Estudo para ${uso}.`;
}

type EditorViewProps = {
  studyId: string;
  descricao: string;
  pasta: string;
  /** A pasta é de outro sistema operacional que o do servidor (ex.: caminho do Linux num servidor Windows). */
  pastaDeOutroSistema?: boolean;
  initialCells: Cell[];
  initialCards?: CardRow[];
  /** Célula a destacar ao abrir (link vindo do calendário). */
  focusCellId?: string | null;
};

export function EditorView({
  studyId,
  descricao,
  pasta,
  pastaDeOutroSistema = false,
  initialCells,
  initialCards = [],
  focusCellId = null,
}: EditorViewProps) {
  const { cells, saveState, changeText, addBelow, split, remove, undoRemove, reorder, togglePin, resizeImage, saveNow } =
    useEditorDocument(studyId, initialCells);
  const { toast, show, hide } = useToast();
  const [mode, setMode] = useState<EditorMode>("default");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  // Célula que recebe a imagem enquanto o diálogo está aberto; o ref é lido nos eventos de foco.
  const [imageTarget, setImageTarget] = useState<string | null>(null);
  const [emojiTarget, setEmojiTarget] = useState<string | null>(null);
  // Vale para os dois diálogos (imagem e emoji): a célula continua em edição enquanto um está aberto.
  const imageOpenRef = useRef(false);
  const summarizingRef = useRef(false);
  const [summarizing, setSummarizing] = useState(false);
  const narratingRef = useRef(false);
  const [narrating, setNarrating] = useState(false);
  /** Narrações guardadas na pasta do Estudo, por id de célula. */
  const [audios, setAudios] = useState<Record<string, CellAudioMeta>>({});
  const textareasRef = useRef(new Map<string, HTMLTextAreaElement>());
  const [cards, setCards] = useState<CardRow[]>(initialCards);
  const [cardForm, setCardForm] = useState<{ cellId: string; pergunta: string; card?: CardRow } | null>(null);
  const [listCell, setListCell] = useState<string | null>(null);
  const cardCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const card of cards) counts[card.cellId] = (counts[card.cellId] ?? 0) + 1;
    return counts;
  }, [cards]);
  function upsertCard(card: CardRow) {
    setCards((current) => [card, ...current.filter((item) => item.id !== card.id)]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)));
  }
  async function openCard() {
    const source = await captureCardSource(window.getSelection(), editingId, focusedId, cells);
    if (source.cellId) setCardForm({ cellId: source.cellId, pergunta: source.pergunta });
  }
  async function beforeCreateCard(): Promise<boolean> {
    // Inclui a célula vazia inicial, que ainda pode não existir no banco.
    if (pending || !initialCells.some((cell) => cell.id === cardForm?.cellId)) {
      if (!pending && cardForm) {
        const result = await import("../../actions").then(({ saveStudyContent }) => saveStudyContent(studyId, cells));
        return result.ok;
      }
      return (await saveNow()) === "saved";
    }
    return true;
  }

  const imageProblem = useMemo(() => folderProblem(pasta, pastaDeOutroSistema, "usar imagens"), [pasta, pastaDeOutroSistema]);
  const audioProblem = useMemo(() => folderProblem(pasta, pastaDeOutroSistema, "narrar"), [pasta, pastaDeOutroSistema]);
  const imagesEnabled = imageProblem === null;
  const pending = saveState.status !== "idle" && saveState.status !== "saved";
  const guard = useUnsavedGuard(pending);

  const exists = (id: string | null): id is string => id !== null && cells.some((cell) => cell.id === id);
  const activeEditingId = mode !== "preview" && exists(editingId) ? editingId : null;
  // A barra age na célula em edição; em Dividida, na última célula focada.
  const targetId = mode === "default" ? activeEditingId : mode === "split" && exists(focusedId) ? focusedId : null;

  const registerTextarea = useCallback((id: string, element: HTMLTextAreaElement | null) => {
    if (element) textareasRef.current.set(id, element);
    else textareasRef.current.delete(id);
  }, []);

  const idOfTextarea = useCallback((element: EventTarget | null): string | null => {
    for (const [id, textarea] of textareasRef.current) {
      if (textarea === element) return id;
    }
    return null;
  }, []);

  const formatCell = useCallback(
    (id: string, action: FormatAction) => {
      const textarea = textareasRef.current.get(id);
      if (!textarea) return;
      const edit = applyFormat(textarea.value, textarea.selectionStart, textarea.selectionEnd, action);
      applyEditToTextarea(textarea, edit, (value) => changeText(id, value));
    },
    [changeText],
  );

  const handleSave = useCallback(async () => {
    const result = await saveNow();
    if (result === "saved") show("Documento salvo.");
    else if (result === "invalid") show(CONTENT_LIMIT_MESSAGE);
  }, [saveNow, show]);

  // Atalhos: Ctrl+S em qualquer lugar; Ctrl+B / Ctrl+I na textarea de uma célula.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      const key = event.key.toLowerCase();
      if (key === "s") {
        event.preventDefault();
        void handleSave();
        return;
      }
      if (key !== "b" && key !== "i") return;
      const id = idOfTextarea(event.target);
      if (id === null) return;
      event.preventDefault();
      formatCell(id, key === "b" ? "bold" : "italic");
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [formatCell, handleSave, idOfTextarea]);

  // Clicar fora da célula em edição e da barra encerra a edição. A saída de foco da célula não
  // basta: com o foco já na barra (ou no Safari, que não foca botões), ela não acontece de novo.
  useEffect(() => {
    if (mode !== "default" || activeEditingId === null) return;
    function onPointerDown(event: PointerEvent) {
      if (imageOpenRef.current) return;
      const target = event.target as Element | null;
      if (!target?.closest) return;
      if (target.closest("[data-keep-editing]")) return;
      if (target.closest("[data-cell-id]")?.getAttribute("data-cell-id") === activeEditingId) return;
      setEditingId(null);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [mode, activeEditingId]);

  const handleEdit = useCallback((id: string) => setEditingId(id), []);

  const handleStopEditing = useCallback(() => {
    // O diálogo de imagem tira o foco da textarea, mas a célula continua em edição.
    if (imageOpenRef.current) return;
    setEditingId(null);
  }, []);

  const handleAddBelow = useCallback(
    (id: string) => {
      const newId = addBelow(id);
      if (newId !== null) setEditingId(newId);
    },
    [addBelow],
  );

  function handleSplit() {
    if (targetId === null) return;
    const textarea = textareasRef.current.get(targetId);
    if (!textarea) return;
    if (cells.length >= MAX_CELLS) {
      show("O documento já está no limite de células.");
      return;
    }
    const newId = split(targetId, textarea.selectionStart);
    if (newId === null) {
      show("Coloque o cursor no meio do texto para cortar a célula.");
      return;
    }
    if (mode === "default") setEditingId(newId);
    else setFocusedId(newId);
  }

  const handleDelete = useCallback(
    (id: string) => {
      const removed = remove(id);
      if (!removed) return;
      show("Célula excluída.", () => {
        hide();
        undoRemove(removed);
      });
    },
    [remove, undoRemove, show, hide],
  );

  // Célula atual para a IA: a mesma do botão de card (em edição ou a última focada).
  const currentId = exists(editingId) ? editingId : exists(focusedId) ? focusedId : null;

  // Depois do `await` da IA, `cells` do fechamento está velho: o ref diz se a célula ainda existe.
  const cellsRef = useRef(cells);
  useEffect(() => {
    cellsRef.current = cells;
  }, [cells]);

  async function handleSummarize() {
    if (summarizingRef.current || currentId === null) return;
    const sourceId = currentId;
    const text = cells.find((cell) => cell.id === sourceId)?.texto ?? "";
    if (cells.length >= MAX_CELLS) {
      show("O documento já está no limite de células.");
      return;
    }
    if (text.trim() === "") {
      show("A célula está vazia.");
      return;
    }
    summarizingRef.current = true;
    setSummarizing(true);
    try {
      const result = await summarizeText(text);
      if (!result.ok) {
        show(result.message);
        return;
      }
      if (!cellsRef.current.some((cell) => cell.id === sourceId)) {
        show("A célula foi excluída; o resumo foi descartado.");
        return;
      }
      const newId = addBelow(sourceId);
      if (newId === null) {
        show("O documento já está no limite de células.");
        return;
      }
      changeText(newId, result.text);
      show("Resumo criado abaixo da célula.");
    } catch {
      show("Não foi possível usar a IA. Tente novamente.");
    } finally {
      summarizingRef.current = false;
      setSummarizing(false);
    }
  }

  // Áudios já narrados (pasta do Estudo): carregados uma vez ao abrir.
  useEffect(() => {
    let active = true;
    void fetchCellAudios(studyId).then((list) => {
      if (!active) return;
      setAudios(Object.fromEntries(list.map((meta) => [meta.cellId, meta])));
    });
    return () => {
      active = false;
    };
  }, [studyId]);

  const currentText = currentId === null ? "" : (cells.find((cell) => cell.id === currentId)?.texto ?? "");
  const narrateHint =
    currentId === null
      ? "Selecione uma célula"
      : audioProblem !== null
        ? audioProblem
        : !/[\p{L}\p{N}]/u.test(toSpeakable(currentText))
          ? "Esta célula não tem texto para narrar"
          : null;

  /** Salva o documento e narra a célula atual (o servidor narra o texto salvo). */
  async function handleNarrate() {
    if (narratingRef.current || currentId === null || narrateHint !== null) return;
    const cellId = currentId;
    narratingRef.current = true;
    setNarrating(true);
    try {
      const saved = await saveNow();
      if (saved === "invalid") {
        show(CONTENT_LIMIT_MESSAGE);
        return;
      }
      if (saved !== "saved") {
        show("Não foi possível salvar o documento; a narração não foi feita.");
        return;
      }
      const result = await narrateCell(studyId, cellId);
      if (!result.ok) {
        show(result.message);
        return;
      }
      setAudios((current) => ({ ...current, [cellId]: result.meta }));
      show("Narração pronta.");
    } finally {
      narratingRef.current = false;
      setNarrating(false);
    }
  }

  const audioViews = useMemo(() => {
    const views: Record<string, CellAudioView> = {};
    cells.forEach((cell, index) => {
      const meta = audios[cell.id];
      if (!meta) return;
      views[cell.id] = {
        ...cellAudioUrls(studyId, cell.id, meta.geradoEm),
        fileName: `${descricao} - célula ${index + 1}.mp3`,
        stale: speechHash(cell.texto) !== meta.hash,
      };
    });
    return views;
  }, [audios, cells, descricao, studyId]);

  const handleImageError = useCallback((message: string) => show(message), [show]);

  function handleModeChange(next: EditorMode) {
    // Os botões de modo não tiram o foco: a textarea focada continua em edição no modo padrão.
    const focused = idOfTextarea(document.activeElement);
    setMode(next);
    if (next === "preview") setEditingId(null);
    else if (next === "default") setEditingId(focused);
  }

  function openImage() {
    if (targetId === null || !imagesEnabled) return;
    imageOpenRef.current = true;
    setImageTarget(targetId);
  }

  function closeImage() {
    imageOpenRef.current = false;
    setImageTarget(null);
  }

  function navigatePinned(id: string, direction: -1 | 1) {
    const start = cells.findIndex((cell) => cell.id === id);
    if (start < 0) return;
    for (let i = start + direction; i >= 0 && i < cells.length; i += direction) {
      if (!cells[i].fixada) continue;
      const element = document.querySelector<HTMLElement>(`[data-cell-id="${cells[i].id}"]`);
      element?.focus({ preventScroll: true });
      element?.scrollIntoView?.({ block: "center" });
      return;
    }
  }

  function openEmoji() {
    if (targetId === null) return;
    imageOpenRef.current = true;
    setEmojiTarget(targetId);
  }

  function closeEmoji() {
    imageOpenRef.current = false;
    setEmojiTarget(null);
  }

  function insertImage(markdown: string) {
    insertAtCaret(imageTarget, markdown);
  }

  function insertEmoji(emoji: string) {
    insertAtCaret(emojiTarget, emoji);
  }

  function insertAtCaret(id: string | null, markdown: string) {
    if (!exists(id)) return;
    const textarea = textareasRef.current.get(id);
    if (textarea?.isConnected) {
      const { value, selectionStart, selectionEnd } = textarea;
      const caret = selectionStart + markdown.length;
      applyEditToTextarea(
        textarea,
        { text: value.slice(0, selectionStart) + markdown + value.slice(selectionEnd), selStart: caret, selEnd: caret },
        (next) => changeText(id, next),
      );
      return;
    }
    const current = cells.find((cell) => cell.id === id)?.texto ?? "";
    changeText(id, current === "" ? markdown : `${current}\n\n${markdown}`);
  }

  return (
    <div className={styles.editor}>
      <header className={styles.header}>
        <Link href="/estudo" className={styles.back}>
          ← Estudo
        </Link>
        <h1 className={styles.title}>{descricao}</h1>
      </header>

      <Toolbar
        mode={mode}
        onModeChange={handleModeChange}
        canFormat={targetId !== null}
        onFormat={(action) => {
          if (targetId !== null) formatCell(targetId, action);
        }}
        onCard={() => void openCard()}
        canCreateCard={exists(editingId) || exists(focusedId)}
        onSummarize={() => void handleSummarize()}
        canSummarize={currentId !== null && !summarizing}
        summarizing={summarizing}
        onNarrate={() => void handleNarrate()}
        canNarrate={narrateHint === null && !narrating}
        narrating={narrating}
        narrateHint={narrateHint ?? undefined}
        onImage={openImage}
        onEmoji={openEmoji}
        onSplit={handleSplit}
        imageDisabled={!imagesEnabled}
        state={saveState}
        onSave={() => void handleSave()}
      />

      {imageProblem === null ? null : <p className={styles.warning}>{imageProblem}</p>}

      <div className={styles.cells}>
        <CellList
          cells={cells}
          mode={mode}
          editingId={activeEditingId}
          studyId={studyId}
          focusCellId={focusCellId}
          cardCounts={cardCounts}
          audios={audioViews}
          onOpenCards={setListCell}
          onReorder={reorder}
          canAddBelow={cells.length < MAX_CELLS}
          onEdit={handleEdit}
          onStopEditing={handleStopEditing}
          onChange={changeText}
          onAddBelow={handleAddBelow}
          onDelete={handleDelete}
          onResizeImage={resizeImage}
          registerTextarea={registerTextarea}
          onFocusCell={setFocusedId}
          onImageError={handleImageError}
          onAudioError={handleImageError}
          onTogglePin={togglePin}
          onNavigatePinned={navigatePinned}
        />
      </div>

      <ImageDialog open={imageTarget !== null} studyId={studyId} onClose={closeImage} onInsert={insertImage} />
      <EmojiDialog open={emojiTarget !== null} onClose={closeEmoji} onInsert={insertEmoji} />
      {cardForm && <CardFormModal
        open
        studyId={studyId}
        cellId={cardForm?.cellId ?? null}
        descricaoEstudo={descricao}
        initialPergunta={cardForm?.pergunta ?? ""}
        editingCard={cardForm?.card ?? null}
        onClose={() => setCardForm(null)}
        onSaved={(card) => { upsertCard(card); setCardForm(null); show(cardForm?.card ? "Card atualizado." : "Card criado."); }}
        onError={show}
        beforeCreate={beforeCreateCard}
      />}
      <CellCardsModal
        open={listCell !== null}
        cellId={listCell ?? ""}
        cards={cards.filter((c) => c.cellId === listCell)}
        onClose={() => setListCell(null)}
        onEdit={(card) => setCardForm({ cellId: card.cellId, pergunta: card.pergunta, card })}
        onDeleted={(card) => setCards((current) => current.filter((c) => c.id !== card.id))}
        onRestored={(card) => upsertCard(card)}
        onNotify={show}
      />
      <UnsavedDialog open={guard.pendingHref !== null} onStay={guard.stay} onLeave={guard.leave} />
      <Toast message={toast?.message ?? ""} visible={toast !== null} onUndo={toast?.onUndo} />
    </div>
  );
}
