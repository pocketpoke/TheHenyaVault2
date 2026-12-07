import type { NextRequest } from 'next/server';
import { deletePicture, PictureEditError, pictureUploadLimit, storePicture } from '../../picture-store';
import { administratorMutation } from '../../vod-access';

function fail(error: unknown, fallback: string) {
  return error instanceof PictureEditError
    ? Response.json({ error: error.message }, { status: error.status })
    : Response.json({ error: fallback }, { status: 500 });
}

export async function POST(request: NextRequest) {
  const actor = await administratorMutation(request);
  if (!actor) return Response.json({ error: 'Administrator access is required.' }, { status: 403 });
  if (!request.body || request.headers.get('content-type') !== 'application/octet-stream') {
    return Response.json({ error: 'Choose an image to upload.' }, { status: 400 });
  }
  try {
    if (Number(request.headers.get('content-length')) > pictureUploadLimit) {
      throw new PictureEditError('Each picture must be 24 MB or smaller.', 413);
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = request.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > pictureUploadLimit) {
          await reader.cancel().catch(() => {});
          throw new PictureEditError('Each picture must be 24 MB or smaller.', 413);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    return Response.json({ picture: await storePicture(Buffer.concat(chunks, size),
      async () => (await administratorMutation(request))?.id === actor.id) });
  } catch (error) {
    return fail(error, 'The picture could not be uploaded.');
  }
}

export async function DELETE(request: NextRequest) {
  if (!await administratorMutation(request)) return Response.json({ error: 'Administrator access is required.' }, { status: 403 });
  try {
    await deletePicture(request.nextUrl.searchParams.get('filename'));
    return Response.json({ ok: true });
  } catch (error) {
    return fail(error, 'The picture could not be deleted.');
  }
}
