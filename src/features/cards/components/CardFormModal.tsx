"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { formatCardText, generateCardAnswer, generateCardQuestion } from "@/features/ai/actions";
import { createCard, updateCard, type CardResult } from "../actions";
import { parseCardInput, type CardFieldErrors } from "../schema";
import type { CardRow } from "../types";
import styles from "./CardFormModal.module.css";

type CardFormModalProps = {
  open: boolean;
  studyId: string;
  cellId: string | null;
  descricaoEstudo: string;
  initialPergunta?: string;
  editingCard?: CardRow | null;
  onClose: () => void;
  onSaved: (card: CardRow) => void;
  onError: (message: string) => void;
  beforeCreate?: () => Promise<boolean>;
};

export function CardFormModal({
  open,
  studyId,
  cellId,
  descricaoEstudo,
  initialPergunta = "",
  editingCard,
  onClose,
  onSaved,
  onError,
  beforeCreate,
}: CardFormModalProps) {
  const [tema, setTema] = useState(editingCard?.tema ?? descricaoEstudo);
  const [pergunta, setPergunta] = useState(editingCard?.pergunta ?? initialPergunta);
  const [resposta, setResposta] = useState(editingCard?.resposta ?? "");
  const [errors, setErrors] = useState<CardFieldErrors>({});
  const [pending, setPending] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [formatting, setFormatting] = useState(false);
  const mountedRef = useRef(true);
  const respostaRef = useRef<HTMLTextAreaElement>(null);
  const perguntaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const shouldFocusResposta = Boolean(editingCard?.pergunta ?? initialPergunta);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = { tema, pergunta, resposta };
    const parsed = parseCardInput(input);
    if (!parsed.ok) {
      setErrors(parsed.fieldErrors);
      return;
    }

    setErrors({});
    setPending(true);
    try {
      let result: CardResult<CardRow>;
      if (editingCard) {
        result = await updateCard(editingCard.id, parsed.data);
      } else if (cellId) {
        if (beforeCreate && !(await beforeCreate())) {
          onError("Salve o documento antes de criar o card.");
          return;
        }
        result = await createCard(studyId, cellId, parsed.data);
      } else {
        onError("Selecione uma célula para criar o card.");
        return;
      }

      if (result.ok) {
        onSaved(result.data);
      } else if (result.fieldErrors) {
        setErrors(result.fieldErrors);
      } else {
        onError(result.message ?? "Não foi possível salvar o card.");
      }
    } catch {
      onError("Não foi possível salvar o card.");
    } finally {
      setPending(false);
    }
  }

  async function handleAi() {
    if (generating) return;
    setGenerating(true);
    try {
      let clipboard = "";
      try {
        clipboard = (await navigator.clipboard.readText()).trim();
      } catch {
        clipboard = "";
      }
      if (!clipboard) {
        onError("Não foi possível ler a área de transferência. Copie o texto (Ctrl+C) e tente de novo.");
        return;
      }

      const question = await generateCardQuestion(clipboard);
      if (!question.ok) {
        onError(question.message);
        return;
      }
      // Sem modal não há onde aplicar o texto, e a segunda chamada seria paga à toa.
      if (!mountedRef.current) return;
      setPergunta(question.text);
      // A resposta antiga não vale para a pergunta nova: se a segunda chamada falhar, não pode sobrar um par trocado.
      setResposta("");

      const answer = await generateCardAnswer(question.text);
      if (!answer.ok) {
        if (mountedRef.current) setResposta("");
        onError(answer.message);
        return;
      }
      if (mountedRef.current) setResposta(answer.text);
    } catch {
      onError("Não foi possível usar a IA. Tente novamente.");
    } finally {
      if (mountedRef.current) setGenerating(false);
    }
  }

  /** Formata em Markdown, pela IA, o texto que já está na Pergunta e na Resposta (campo vazio é pulado). */
  async function handleFormat() {
    if (formatting || generating) return;
    const fields = [
      { campo: "pergunta" as const, sent: pergunta, apply: setPergunta },
      { campo: "resposta" as const, sent: resposta, apply: setResposta },
    ].filter((f) => f.sent.trim() !== "");
    if (fields.length === 0) return;
    setFormatting(true);
    try {
      const results = await Promise.all(fields.map((f) => formatCardText(f.sent, f.campo)));
      if (!mountedRef.current) return;
      results.forEach((result, i) => {
        const { sent, apply } = fields[i];
        if (!result.ok) {
          onError(result.message);
          return;
        }
        // Se o usuário mexeu no campo durante a chamada, o que ele digitou vale mais que a formatação.
        apply((current) => (current === sent ? result.text : current));
      });
    } catch {
      if (mountedRef.current) onError("Não foi possível usar a IA. Tente novamente.");
    } finally {
      if (mountedRef.current) setFormatting(false);
    }
  }

  const busy = generating || formatting;

  if (!open) return null;

  return (
    <Modal open={open} size="xl" title={editingCard ? "Editar card" : "Novo card"} onClose={() => { if (!pending) onClose(); }} initialFocusRef={shouldFocusResposta ? respostaRef : perguntaRef}>
      <form onSubmit={handleSubmit} noValidate className={styles.form}>
        <div className={styles.field}>
          <label htmlFor="card-tema">Tema</label>
          <input
            id="card-tema"
            value={tema}
            maxLength={120}
            required
            aria-invalid={errors.tema ? true : undefined}
            aria-describedby={errors.tema ? "card-tema-error" : undefined}
            onChange={(e) => setTema(e.target.value)}
          />
          {errors.tema && <span id="card-tema-error" className={styles.error}>{errors.tema}</span>}
        </div>

        <div className={styles.columns} data-columns="">
        <div className={styles.field}>
          <label htmlFor="card-pergunta">Pergunta</label>
          {!shouldFocusResposta && <small>Cole o texto com Ctrl+V</small>}
          <textarea
            ref={perguntaRef}
            id="card-pergunta"
            value={pergunta}
            maxLength={5000}
            required
            rows={14}
            aria-invalid={errors.pergunta ? true : undefined}
            onChange={(e) => setPergunta(e.target.value)}
          />
          {errors.pergunta && <span className={styles.error}>{errors.pergunta}</span>}
        </div>

        <div className={styles.field}>
          <label htmlFor="card-resposta">Resposta</label>
          <textarea
            ref={respostaRef}
            id="card-resposta"
            value={resposta}
            maxLength={5000}
            rows={14}
            aria-invalid={errors.resposta ? true : undefined}
            onChange={(e) => setResposta(e.target.value)}
          />
          {errors.resposta && <span className={styles.error}>{errors.resposta}</span>}
        </div>
        </div>

        <div className={styles.actions}>
          <div className={styles.left}>
            <Button variant="secondary" onClick={handleAi} type="button" disabled={busy || pending}>
              {generating ? "Gerando…" : "IA"}
            </Button>
            <Button
              variant="secondary"
              onClick={handleFormat}
              type="button"
              title="Formatar a pergunta e a resposta em Markdown com IA"
              disabled={busy || pending || (pergunta.trim() === "" && resposta.trim() === "")}
            >
              {formatting ? "Formatando…" : "Formatar"}
            </Button>
          </div>
          <div className={styles.right}>
            <Button variant="secondary" onClick={onClose} type="button" disabled={pending}>
              Cancelar
            </Button>
            <Button variant="primary" type="submit" disabled={pending || busy}>
              Salvar
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}