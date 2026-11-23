// Tipo do áudio da narração de uma célula, compartilhado pelo servidor (`cell-audio.ts`) e pelo editor (cliente).
export type CellAudioMeta = { cellId: string; hash: string; geradoEm: string };
