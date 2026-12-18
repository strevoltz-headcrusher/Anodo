import { invoke } from '@tauri-apps/api/core';
import { cleanPath, type Entry, type Storage } from './storage';

/** Pasta de notas real no disco (Google Drive, OneDrive ou local), via comandos Rust. */
export class TauriStorage implements Storage {
  constructor(readonly root: string) {}

  list(): Promise<Entry[]> {
    return invoke<Entry[]>('vault_list', { root: this.root });
  }
  listUnder(dir: string): Promise<Entry[]> {
    return invoke<Entry[]>('vault_list_under', { root: this.root, path: cleanPath(dir) });
  }
  read(path: string): Promise<string> {
    return invoke<string>('vault_read', { root: this.root, path: cleanPath(path) });
  }
  write(path: string, content: string): Promise<void> {
    return invoke('vault_write', { root: this.root, path: cleanPath(path), content });
  }
  async readBytes(path: string): Promise<Uint8Array> {
    const buf = await invoke<ArrayBuffer>('vault_read_bytes', { root: this.root, path: cleanPath(path) });
    return new Uint8Array(buf);
  }
  writeBytes(path: string, data: Uint8Array): Promise<void> {
    // Corpo binário direto, sem passar por JSON; a pasta e o caminho vão no cabeçalho.
    return invoke('vault_write_bytes', data, {
      headers: { 'x-anodo-root': encodeURIComponent(this.root), 'x-anodo-path': encodeURIComponent(cleanPath(path)) },
    });
  }
  mkdir(path: string): Promise<void> {
    return invoke('vault_mkdir', { root: this.root, path: cleanPath(path) });
  }
  rename(from: string, to: string): Promise<void> {
    return invoke('vault_rename', { root: this.root, from: cleanPath(from), to: cleanPath(to) });
  }
  exists(path: string): Promise<boolean> {
    return invoke<boolean>('vault_exists', { root: this.root, path: cleanPath(path) });
  }
  remove(path: string): Promise<void> {
    return invoke('vault_remove', { root: this.root, path: cleanPath(path) });
  }
  importFolder(source: string, dest: string): Promise<number> {
    return invoke<number>('vault_import', { root: this.root, source, dest: cleanPath(dest) });
  }
  copyIn(source: string, dest: string): Promise<void> {
    return invoke('vault_copy_in', { root: this.root, source, dest: cleanPath(dest) });
  }
}

export const isTauri = (): boolean => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
