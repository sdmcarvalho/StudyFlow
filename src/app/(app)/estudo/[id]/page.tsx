import type { Metadata } from "next";
import Link from "next/link";
import { cache } from "react";
import { listStudyCards } from "@/features/cards/queries";
import { EditorView } from "@/features/estudo/editor/components/EditorView";
import { isForeignPath } from "@/features/estudo/path-api";
import { getStudyDocument } from "@/features/estudo/queries";
import { getCurrentUser, requireUser } from "@/lib/current-user";
import styles from "./page.module.css";

// generateMetadata e a página leem o mesmo documento: uma consulta por requisição.
const loadDocument = cache(getStudyDocument);

export async function generateMetadata({ params }: PageProps<"/estudo/[id]">): Promise<Metadata> {
  const { id } = await params;
  // Sem sessão a página redireciona para /login; os metadados não consultam o documento nem revelam o título.
  if (!(await getCurrentUser())) return { title: "StudyFlow" };
  const doc = await loadDocument(id);
  return { title: doc ? `${doc.descricao} · StudyFlow` : "Registro não encontrado · StudyFlow" };
}

export default async function EstudoEditorPage({ params, searchParams }: PageProps<"/estudo/[id]">) {
  await requireUser();
  const { id } = await params;
  const { celula } = await searchParams;
  const doc = await loadDocument(id);

  if (!doc) {
    return (
      <div className={styles.notFound}>
        <h1 className={styles.title}>Registro não encontrado</h1>
        <Link href="/estudo" className={styles.back}>
          ← Estudo
        </Link>
      </div>
    );
  }

  const cards = await listStudyCards(doc.id);
  // `?celula=<id>` (vindo do calendário): o editor rola até a célula e a foca.
  const focusCellId = typeof celula === "string" && celula.length > 0 && celula.length <= 64 ? celula : null;
  // `key`: abrir outro Estudo recomeça o editor (células, salvamento e modo).
  return (
    <EditorView
      key={doc.id}
      studyId={doc.id}
      descricao={doc.descricao}
      pasta={doc.pasta}
      pastaDeOutroSistema={isForeignPath(doc.pasta)}
      initialCells={doc.cells}
      initialCards={cards}
      focusCellId={focusCellId}
    />
  );
}
