import type { NextRequest } from 'next/server';
import { ModelEditError, saveModel } from '../../model-editor-store';
import { administratorMutation } from '../../vod-access';

export async function POST(request: NextRequest) {
  const actor = await administratorMutation(request);
  if (!actor) {
    return Response.json({ error: 'Administrator access is required.' }, { status: 403 });
  }
  const size = Number(request.headers.get('content-length'));
  if (!size || size > 32 * 1024 * 1024) {
    return Response.json({ error: 'The model form must be under 32 MB.' }, { status: 413 });
  }
  try {
    const form = await request.formData().catch(() => { throw new ModelEditError('The model form could not be read.'); });
    return Response.json({ slug: await saveModel(form, async () => (await administratorMutation(request))?.id === actor.id) });
  } catch (error) {
    if (error instanceof ModelEditError) return Response.json({ error: error.message }, { status: error.status });
    console.error('Model save failed', error);
    return Response.json({ error: 'The model could not be saved.' }, { status: 500 });
  }
}
