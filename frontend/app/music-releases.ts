export const songsAndCovers = 'Songs & Covers';
export const releaseHref = (videoId: string) => '/music/releases/' + encodeURIComponent(videoId);
export const releaseThumbnail = (videoId: string) => `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;
export type MusicRelease = { title: string; videoId: string; kind: 'Cover' | 'Original song'; collaborators?: string };
export const defaultReleases: MusicRelease[] = [
  { title: 'Umapyoi Densetsu', videoId: 'avcqy_RFHgg', kind: 'Cover', collaborators: 'Ironmouse, Kson, K9Kuro & Michi Mochievee' },
  { title: 'Tengoku Jigoku', videoId: 's4W2q-kjQGI', kind: 'Cover', collaborators: 'Ironmouse' },
  { title: 'Butter-Fly', videoId: 'Y-qSCopTXxw', kind: 'Cover' },
  { title: 'AI SCREAM! (AI♡SCREAM!)', videoId: '6Y5vDWI0tIo', kind: 'Cover', collaborators: 'Ironmouse & Michi Mochievee' },
  { title: 'Simple and Clean (光)', videoId: '7SnY-6c9TKk', kind: 'Cover' },
  { title: 'Umbrella (with Haruka Karibu)', videoId: '1wjq3gwHNkI', kind: 'Original song' },
  { title: 'The Lazy Song', videoId: 'qJY_LjTqBck', kind: 'Cover' },
  { title: 'Discommunication Alien (ディスコミュ星人)', videoId: 'Eb2cZ16tm1o', kind: 'Cover' },
  { title: 'This Is Halloween', videoId: 'YtkXQh2nOfc', kind: 'Cover', collaborators: 'VShojo ensemble' },
  { title: 'Kyoufuu All Back (強風オールバック)', videoId: 'lh9BlCjshUU', kind: 'Cover' },
];
