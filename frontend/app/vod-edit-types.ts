import type { Annotation } from './catalog';

export type VodFields = {
  title: string; categories: string[]; tags: Annotation[]; chatOffset: number; tagsOffset: number;
  thumbnail: string | null;
};
export type VodEditState = { fields: VodFields; private: boolean };
export type VodAudit = {
  id: number; recording: string; actor: string; at: number; before: VodEditState; after: VodEditState; undone: number | null;
};
