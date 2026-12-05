import { lireOptionsPdf, requeteOptionsPdf } from '~~/shared/codex/pdf'

/**
 * PDF d'un codex.
 * `?version=` : une REV de l'historique ; sinon la version publiée.
 *
 * Chromium coûte plusieurs secondes de CPU par PDF : c'est lui qui a fait
 * dépasser le quota Vercel. Un PDF de version publiée est donc imprimé une seule
 * fois puis servi depuis R2 par une redirection :
 * - composition par défaut : le PDF figé à la publication (figé ici s'il manque) ;
 * - composition choisie dans la visionneuse : un fichier par version et par
 *   composition, imprimé à la première demande.
 * Chromium ne tourne plus à chaque fois que pour les brouillons.
 */
export default defineEventHandler(async (event) => {
  const slug = getRouterParam(event, 'slug') ?? ''
  if (!/^[a-z0-9-]+$/.test(slug)) throw createError({ statusCode: 400, statusMessage: 'slug invalide' })
  const requete = getQuery(event) as Record<string, unknown>
  const demandee = typeof requete.version === 'string' ? requete.version : ''
  const brouillon = !!requete.brouillon
  const composition = requeteOptionsPdf(lireOptionsPdf(requete))
  const origine = getRequestURL(event).origin

  if (!brouillon) {
    const version = demandee || (await lireReference(slug)).version
    if (version) {
      let url: string | null = null
      try {
        if (composition) {
          url = await pdfCompositionFigee(origine, slug, version, composition)
        } else {
          url = (await listerVersions(slug)).find((v) => v.version === version)?.pdf_url
            ?? await figerPdfVersion(origine, slug, version)
        }
      } catch (e) {
        console.warn(`[codex] PDF de ${slug} v${version} ${composition} non figé : ${(e as Error).message}`)
      }
      if (url) {
        // la version courante peut être republiée : redirection gardée peu de temps
        setHeader(event, 'Cache-Control', demandee ? 'public, max-age=31536000, immutable' : 'public, max-age=60, s-maxage=60')
        return sendRedirect(event, url, 302)
      }
    }
  }

  // brouillon, codex jamais publié, ou R2 indisponible : impression à la volée
  const pdf = await genererPdfCodex(origine, slug, requete)
  setHeader(event, 'Content-Type', 'application/pdf')
  setHeader(event, 'Content-Disposition', `inline; filename="codex-${slug}${demandee ? `-v${demandee}` : ''}.pdf"`)
  if (brouillon) setHeader(event, 'Cache-Control', 'no-store')
  else if (demandee) setHeader(event, 'Cache-Control', 'public, max-age=31536000, immutable')
  else setHeader(event, 'Cache-Control', 'public, max-age=0, s-maxage=300, stale-while-revalidate=3600')
  return pdf
})
