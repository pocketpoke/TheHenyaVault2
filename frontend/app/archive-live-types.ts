export type LiveProgram = {
  title: string;
  streamNumber: number;
  thumbnail: string | null;
  href: string;
};

export type LiveSchedule = {
  serverTime: number;
  current: (LiveProgram & { start: number; end: number; video: string }) | null;
  next: LiveProgram | null;
};
