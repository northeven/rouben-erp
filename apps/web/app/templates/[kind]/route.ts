import { templateFile, TEMPLATE_KINDS, type TemplateKind } from '@/lib/templates';

export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  if (!(kind in TEMPLATE_KINDS)) return new Response('找不到範本', { status: 404 });
  const buf = await templateFile(kind as TemplateKind);
  const name = `${TEMPLATE_KINDS[kind as TemplateKind]}.xlsx`;
  return new Response(new Uint8Array(buf), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${kind}-template.xlsx"; filename*=UTF-8''${encodeURIComponent(name)}`,
      'Cache-Control': 'no-store',
    },
  });
}
