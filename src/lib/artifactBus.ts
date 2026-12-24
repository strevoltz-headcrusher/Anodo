import { FieldMemory } from './cards';

// Ligações entre o editor de notas e a tela de Artefatos.

/** Clique num link de cartão ou arquivo dentro da nota. */
export const openArtifactHandler: { current: ((path: string) => void) | null } = { current: null };

/** "Virar cartão" num bloco de comando da nota. */
export const makeCardHandler: { current: ((command: string) => void) | null } = { current: null };

/** Campos já preenchidos nos cartões, até clicar em Limpar ou fechar o Ânodo. */
export const fieldMemory = new FieldMemory();

/** Clique num link de outra nota (ex.: a nota da visita, no diário). */
export const openNoteHandler: { current: ((path: string) => void) | null } = { current: null };

/** Clique no link de um evento do Google Agenda dentro de uma nota. Recebe o código do evento. */
export const openEventHandler: { current: ((eid: string) => void) | null } = { current: null };
