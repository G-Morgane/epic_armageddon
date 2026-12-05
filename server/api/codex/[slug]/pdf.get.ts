import { lireOptionsPdf, requeteOptionsPdf } from '~~/shared/codex/pdf'

/**
 * PDF d'un codex.
 * `?version=` : une REV de l'historique ; sinon la version publiée.
 *
 * Chromium coûte plusieurs secondes de CPU par PDF : c'est lui qui a fait
 * dépasser le quota Vercel. Un PDF publié, dans la composition par défaut, est
 * donc toujours servi depuis R2 par une redirection. S'il n'a pas encore été
 * figé (publié avant le figeage, ou figeage raté), on le fige ici une fois pour
 * toutes. Chromium ne tourne plus que pour les brouillons et les compositions
 * choisies dans la visionneuse.
 */
export default defineEventHandler(async (event) => {
  const slug = getRouterParam(event, 'slug') ?? ''
  if (!/^[a-z0-9-]+$/.test(slug)) throw createError({ statusCode: 400, statusMessage: 'slug invalide' })
  const requete = getQuery(event) as Record<string, unknown>
  const demandee = typeof requete.version === 'string' ? requete.version : ''
  const brouillon = !!requete.brouillon
  const compositionParDefaut = requeteOptionsPdf(lireOptionsPdf(requete)) === ''

  if (!brouillon && compositionParDefaut) {
    const version = demandee || (await lireReference(slug)).version
    if (version) {
      let url = (await listerVersions(slug)).find((v) => v.version === version)?.pdf_url ?? null
      if (!url) {
        try {
          url = await figerPdfVersion(getRequestURL(event).origin, slug, version)
        } catch (e) {
          console.warn(`[codex] PDF de ${slug} v${version} non figé : ${(e as Error).message}`)
        }
      }
      if (url) {
        // la version courante peut être republiée : redirection gardée peu de temps
        setHeader(event, 'Cache-Control', demandee ? 'public, max-age=31536000, immutable' : 'public, max-age=60, s-maxage=60')
        return sendRedirect(event, url, 302)
      }
    }
  }

  const pdf = await genererPdfCodex(getRequestURL(event).origin, slug, requete)
  setHeader(event, 'Content-Type', 'application/pdf')
  setHeader(event, 'Content-Disposition', `inline; filename="codex-${slug}${demandee ? `-v${demandee}` : ''}.pdf"`)
  // Une version passée ne bouge plus ; la version courante peut être republiée.
  if (brouillon) setHeader(event, 'Cache-Control', 'no-store')
  else if (demandee) setHeader(event, 'Cache-Control', 'public, max-age=31536000, immutable')
  else setHeader(event, 'Cache-Control', 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400')
  return pdf
})
