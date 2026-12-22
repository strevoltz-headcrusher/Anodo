import { FieldMemory } from './cards';

// Ligações entre o editor de notas e a tela de Artefatos.

/** Clique num link de cartão ou arquivo dentro da nota. */
export const openArtifactHandler: { current: ((path: string) => void) | null } = { current: null };

/** "Virar cartão" num bloco de comando da nota. */
export const makeCardHandler: { current: ((command: string) => void) | null } = { current: null };

/** Campos já preenchidos nos cartões, até clicar em Limpar ou fechar o Ânodo. */
export const fieldMemory = new FieldMemory();
