export type LiveProgram = {
  title: string;
  streamNumber: number;
  thumbnail: string | null;
  href: string;
};

export type LiveSchedule = {
  serverTime: number;
  current: (LiveProgram & { start: number; end: number; video: string; chat?: LiveChat }) | null;
  next: LiveProgram | null;
};

export type LiveChat = { url: string; offset: number; excerptStart: number };
