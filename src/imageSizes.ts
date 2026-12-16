// Apenas fotos com nome imutável gerado pelo blog. Não transformar logos,
// links externos, banners, URLs com parâmetros ou formatos animados.
const PHOTO = /^[a-f0-9]{16}\.(?:png|jpe?g)$/i;

export function photoUrl(src: string, size: 'card' | 'medium'): string {
  return src.startsWith('/img/') && PHOTO.test(src.slice(5)) ? src + '?size=' + size : src;
}

// Lista fechada: no máximo dois novos objetos por foto, sem larguras arbitrárias.
export function photoWidth(key: string, size: string | null): number | undefined {
  if (!PHOTO.test(key)) return undefined;
  if (size === 'card') return 384;
  if (size === 'medium') return 768;
}
