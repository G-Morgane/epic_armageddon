<script setup lang="ts">
import type { Arme, Codex, Section, Unite } from '~~/shared/codex/schema'
import { indexerCodex } from '~~/shared/codex/engine'
import { lignesFormation, prefixeFormation, phraseSousFormations, phraseOption, nomOption, coutOptionPdf, lignesOption, sousTitreSection, optionsDeSection, armesPossiblesLignes, liaisonLigne } from '~~/shared/codex/phrases'
import { ABREVIATIONS } from '~~/shared/codex/abreviations'
import { lireOptionsPdf, trierParType, lignesComplementaires } from '~~/shared/codex/pdf'
import { paragraphesEnrichis, enrichir, tableauRegle, estTableau } from '~~/shared/codex/markdown'

definePageMeta({ layout: false })

const route = useRoute()
const slug = route.params.slug as string
const source = new URLSearchParams()
if (route.query.brouillon) source.set('brouillon', '1')
if (typeof route.query.version === 'string' && route.query.version) source.set('version', route.query.version)
const { data: codex, error } = await useFetch<Codex>(`/api/codex/${slug}${source.size ? `?${source}` : ''}`)
if (error.value || !codex.value) throw createError({ statusCode: 404, statusMessage: 'Codex introuvable' })

const c = codex.value
const idx = indexerCodex(c)
const couleur = c.codex.couleur ?? '#8a6d3b'

/** Composition du document, pilotée par la query string (voir shared/codex/pdf.ts). */
const opts = lireOptionsPdf(route.query as Record<string, unknown>)
const paysage = opts.orientation === 'paysage'
const echelle = useEchellePapier(paysage)
useHead({
  title: `Codex ${c.codex.nom}`,
  htmlAttrs: { class: 'print' },
  style: [{ innerHTML: `@page { size: A4 ${paysage ? 'landscape' : 'portrait'}; margin: 12mm 12mm 14mm 12mm; }
@page couverture { size: A4 ${paysage ? 'landscape' : 'portrait'}; margin: 0; }` }],
})

const paragraphes = (md?: string) => paragraphesEnrichis(md)
/** listes d'armes et d'équipements : imprimées en tableaux pleine largeur, sous le texte en colonnes */
const regles = c.codex.regles_md.map((r) => ({ ...r, tableau: tableauRegle(r.texte) }))
const reglesTexte = regles.filter((r) => !r.tableau)
const reglesTableaux = regles.filter((r) => r.tableau)

/** numérotation : seules les pages retenues comptent */
const pages = computed(() => {
  const n: string[] = []
  if (opts.couverture) n.push('couverture')
  n.push('regles', 'liste')
  if (opts.profils) n.push('profils')
  if (opts.references) n.push('references')
  if (opts.abreviations) n.push('abreviations')
  return n
})
const numero = (cle: string) => pages.value.indexOf(cle) + 1

/** Regroupe les sections qui partagent un même sous_titre explicite (« SUPPORTS… ») pour les afficher côte à côte. */
const groupes = computed(() => {
  const out: Array<{ bandeau?: string; sections: Section[] }> = []
  const secs = c.sections
  secs.forEach((s, i) => {
    // bandeau seulement quand deux sections voisines partagent le même sous-titre (« SUPPORTS… » côte à côte)
    const partage = !!s.sous_titre && (secs[i - 1]?.sous_titre === s.sous_titre || secs[i + 1]?.sous_titre === s.sous_titre)
    const bandeau = partage ? s.sous_titre : undefined
    const dernier = out[out.length - 1]
    if (bandeau && dernier?.bandeau === bandeau) dernier.sections.push(s)
    else out.push({ bandeau, sections: [s] })
  })
  return out
})
const sousTitre = (s: Section, bandeau?: string) => {
  const genere = sousTitreSection(idx, s)
  const explicite = s.sous_titre && s.sous_titre !== bandeau ? s.sous_titre : undefined
  return [explicite, explicite ? undefined : genere].filter(Boolean).join('. ')
}

const initiativeTexte = computed(() => {
  const ex = c.codex.initiative.exceptions.map((e) => `${e.portee} : initiative ${e.valeur}`).join('. ')
  return `Les armées ${c.codex.nom} ont une valeur stratégique de ${c.codex.valeur_strategique}. ${ex ? ex + '. ' : ''}Les autres formations ont une initiative de ${c.codex.initiative.defaut}.`
})

/** Feuilles de références : les unités dans l'ordre d'apparition dans les formations, puis le reste. */
const unitesOrdonnees = computed<Unite[]>(() => {
  const vues = new Set<string>()
  const out: Unite[] = []
  const pousser = (id: string) => { const u = idx.unites.get(id); if (u && !vues.has(id)) { vues.add(id); out.push(u) } }
  for (const s of c.sections) for (const fid of s.formations) {
    const f = idx.formations.get(fid)
    for (const v of f?.variantes ?? []) for (const l of v.composition) {
      if ('unite' in l) pousser(l.unite)
      else if ('choix' in l) l.choix.parmi.forEach((p) => pousser(p.unite))
      else if ('transports_possibles' in l) l.transports_possibles.unites.forEach(pousser)
      else pousser(l.transports.unite)
    }
  }
  for (const u of c.unites) pousser(u.id)
  return trierParType(out)
})

const lignesArmes = (u: Unite) => (u.armes.length ? u.armes : [{ nom: '', portee: '', puissance: '' }])
/** armes au choix derrière une ligne générique (« 2x Armes de Bras ») */
const choixArmes = (a: Arme) => armesPossiblesLignes(idx, a)
/** lignes occupées par les armes d'une unité, celles des armes au choix comprises */
const nbLignesArmes = (u: Unite) => lignesArmes(u).reduce((n, a) => n + (choixArmes(a).length ? 2 : 1), 0)
/** lignes sous le profil : capacité de dommage, critique, notes (seulement si renseignées) */
const complements = (u: Unite, compact = false) => lignesComplementaires(u, compact)
/** lignes d'une unité dans la feuille de références : ses armes, plus la ligne de notes sous les armes */
const nbLignesUnite = (u: Unite) => nbLignesArmes(u) + (complements(u, true).length ? 1 : 0)
const colonneOptions = (s: Section) => !!s.colonne_options
/** améliorations de la formation, dans l'ordre de la colonne « Améliorations » */
const idsOptionsFormation = (fid: string) => {
  const f = idx.formations.get(fid)
  if (!f) return []
  const s = idx.sectionDe.get(fid)
  const ids = f.options ?? s?.options ?? []
  return [...new Set([...ids, ...f.options_plus])].filter((o) => !f.options_moins.includes(o) && !idx.options.get(o)?.masque_pdf)
}
const optionsFormation = (fid: string) => idsOptionsFormation(fid).map((o) => { const def = idx.options.get(o); return { id: o, nom: def ? nomOption(def) : o } })
/** améliorations cachées du PDF (masque_pdf) : gardées pour le builder seulement */
const visible = (oid: string) => !idx.options.get(oid)?.masque_pdf
/** améliorations imprimées sous le nom de la formation : ajoutées à elle seule, et pas retirées */
const sousFormation = (fid: string) => {
  const f = idx.formations.get(fid)
  return f ? f.options_plus.filter((o) => visible(o) && !f.options_moins.includes(o) && !f.options_pas_dessous.includes(o)) : []
}
const optionsPdf = (s: Section) => optionsDeSection(idx, s).filter((o) => !o.masque_pdf)

/**
 * Notes de bas de tableau d'une section, numérotées 1, 2, 3… dans l'ordre où
 * les améliorations apparaissent. Une même note (même texte) n'est imprimée
 * qu'une fois, avec un seul numéro, qu'elle vienne des notes de section
 * (note_ref) ou d'une amélioration (note_md).
 */
const notesParSection = new Map<string, { notes: Array<{ n: number; texte: string }>; marques: Map<string, number[]> }>()
const notesSection = (s: Section) => {
  const deja = notesParSection.get(s.id)
  if (deja) return deja
  const notes: Array<{ n: number; texte: string }> = []
  const parTexte = new Map<string, number>()
  const marques = new Map<string, number[]>()
  const numero = (texte: string) => {
    const t = texte.trim()
    let n = parTexte.get(t)
    if (!n) { n = notes.length + 1; parTexte.set(t, n); notes.push({ n, texte: t }) }
    return n
  }
  const ordre = [
    ...s.formations.flatMap((fid) => (colonneOptions(s) ? idsOptionsFormation(fid) : [])),
    ...(s.tableau_options ? optionsPdf(s).map((o) => o.id) : []),
  ]
  for (const oid of new Set(ordre)) {
    const o = idx.options.get(oid)
    if (!o) continue
    const ns: number[] = []
    if (o.note_ref && s.notes[o.note_ref]?.trim()) ns.push(numero(s.notes[o.note_ref]!))
    if (o.note_md) ns.push(numero(o.note_md))
    if (ns.length) marques.set(oid, [...new Set(ns)])
  }
  for (const t of Object.values(s.notes)) if (t.trim()) numero(t)
  const res = { notes, marques }
  notesParSection.set(s.id, res)
  return res
}
const marqueNoteOption = (oid: string, s?: Section) => (s ? (notesSection(s).marques.get(oid) ?? []).join(',') : '')
const pied = `CODEX ${c.codex.nom.toUpperCase()} - EAFR - REV ${c.codex.version}`
</script>

<template>
  <div class="doc" :class="{ paysage }" data-pret :style="{ '--accent': couleur, zoom: echelle }">
    <!-- Couverture (optionnelle) : même mise en page, avec l'illustration en fond si le codex en a une -->
    <section v-if="opts.couverture" class="page couverture" :class="{ illustree: !!c.codex.illustration }">
      <div v-if="c.codex.illustration" class="couverture-fond" :style="{ backgroundImage: `url(${c.codex.illustration})` }" />
      <div class="couverture-bloc">
        <img v-if="c.codex.logo" class="couverture-logo" :src="c.codex.logo" alt="">
        <div class="couverture-bande" />
        <p class="couverture-sur">Epic Armageddon</p>
        <h1 class="couverture-titre">{{ c.codex.nom }}</h1>
        <p class="couverture-sous">Liste d'armée {{ c.codex.faction }}</p>
        <blockquote v-if="c.codex.citation" class="couverture-citation">
          « {{ c.codex.citation.texte }} »
          <footer v-if="c.codex.citation.auteur">{{ c.codex.citation.auteur }}</footer>
        </blockquote>
        <p class="couverture-version">Version {{ c.codex.version }}</p>
        <div class="couverture-bande bas" />
      </div>
    </section>

    <!-- Présentation et règles spéciales -->
    <section class="page">
      <div class="titre-bloc">
        <img v-if="c.codex.logo" class="titre-logo" :src="c.codex.logo" alt="">
        <h1 class="titre">{{ c.codex.nom }}</h1>
      </div>
      <!-- texte au fil de deux colonnes : la seconde ne démarre qu'une fois la première remplie -->
      <div class="colonnes">
        <blockquote v-if="c.codex.citation && !opts.couverture" class="citation">
          « {{ c.codex.citation.texte }} »
          <footer v-if="c.codex.citation.auteur">{{ c.codex.citation.auteur }}</footer>
        </blockquote>
        <div class="regle">
          <h2>Utiliser la liste d'armée</h2>
          <!-- eslint-disable-next-line vue/no-v-html -- texte échappé par enrichir() -->
          <template v-for="(p, i) in paragraphes(c.codex.intro_md)" :key="i"><div v-if="estTableau(p)" class="tableau-md" v-html="p" /><p v-else v-html="p" /></template>
        </div>
        <div v-for="r in reglesTexte" :key="r.titre" class="regle">
          <h2>{{ r.titre }}</h2>
          <!-- eslint-disable-next-line vue/no-v-html -- texte échappé par enrichir() -->
          <template v-for="(p, i) in paragraphes(r.texte)" :key="i"><div v-if="estTableau(p)" class="tableau-md" v-html="p" /><p v-else v-html="p" /></template>
        </div>
      </div>
      <!-- listes d'armes et d'équipements : en tableaux, comme les sections de la liste d'armée -->
      <div v-for="r in reglesTableaux" :key="r.titre" class="bloc tableau-regle">
        <div class="entete">
          {{ r.titre }}
          <!-- eslint-disable-next-line vue/no-v-html -- texte échappé par enrichir() -->
          <small v-for="(p, i) in r.tableau!.chapeau" :key="i" v-html="p" />
        </div>
        <table class="liste rayee">
          <thead><tr><th v-for="(col, ci) in r.tableau!.colonnes" :key="ci" :class="{ cout: ci === r.tableau!.colonneCout }">{{ col }}</th></tr></thead>
          <tbody>
            <tr v-for="(ligne, li) in r.tableau!.lignes" :key="li">
              <td v-for="(cell, ci) in ligne" :key="ci" :class="{ nom: ci === 0, cout: ci === r.tableau!.colonneCout, court: r.tableau!.courtes.includes(ci), portee: r.tableau!.colonnes[ci] === 'Portée' }">
                <!-- eslint-disable-next-line vue/no-v-html -- texte échappé par enrichir() -->
                <div v-for="(t, ti) in cell" :key="ti" class="ligne" v-html="t" />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="c.codex.credits" class="credits">{{ c.codex.credits }}</p>
      <div class="pied">{{ numero('regles') }} - {{ pied }}</div>
    </section>

    <!-- Page 2 : liste d'armée -->
    <section class="page">
      <h1 class="titre-liste">Liste d'armée {{ c.codex.nom }}</h1>
      <p class="chapeau">{{ initiativeTexte }}</p>

      <div v-for="(g, gi) in groupes" :key="gi" :class="g.bandeau ? 'groupe' : ''">
        <div v-if="g.bandeau" class="bandeau">{{ g.bandeau }}</div>
        <div :class="g.sections.length > 1 ? 'cote-a-cote' : ''">
          <div v-for="s in g.sections" :key="s.id" class="bloc">
            <div class="entete">
              {{ s.titre }}
              <small v-if="sousTitre(s, g.bandeau)">({{ sousTitre(s, g.bandeau) }})</small>
            </div>
            <table class="liste">
              <thead>
                <tr>
                  <th>Formations</th>
                  <th>Unités</th>
                  <th v-if="idx.formations.get(s.formations[0]!)?.sous_formations || idx.formations.get(s.formations[0]!)?.variantes.some(v => v.sous_formations)">Puissance synaptique</th>
                  <th v-if="colonneOptions(s)">Améliorations</th>
                  <th class="cout">Coût</th>
                </tr>
              </thead>
              <tbody>
                <template v-for="fid in s.formations" :key="fid">
                  <tr v-if="idx.formations.get(fid)">
                    <td class="nom">{{ prefixeFormation(idx, idx.formations.get(fid)!) }}{{ idx.formations.get(fid)!.nom }}</td>
                    <td>
                      <div v-for="(l, li) in lignesFormation(idx, idx.formations.get(fid)!)" :key="li" class="ligne">
                        <span v-if="li > 0" class="ou">ou</span> {{ l.nom && lignesFormation(idx, idx.formations.get(fid)!).length > 1 ? l.nom : l.composition }}
                      </div>
                      <div v-for="oid in sousFormation(fid)" :key="oid" class="ligne italique">{{ phraseOption(idx, idx.options.get(oid)!) }}</div>
                      <div v-if="idx.formations.get(fid)!.description" class="ligne italique">{{ idx.formations.get(fid)!.description }}</div>
                    </td>
                    <td v-if="idx.formations.get(s.formations[0]!)?.sous_formations || idx.formations.get(s.formations[0]!)?.variantes.some(v => v.sous_formations)">
                      {{ phraseSousFormations(idx.formations.get(fid)!) }}
                    </td>
                    <td v-if="colonneOptions(s)" class="petit"><template v-for="(o, oi) in optionsFormation(fid)" :key="o.id">{{ oi ? ', ' : '' }}{{ o.nom }}<sup v-if="marqueNoteOption(o.id, s)" class="renvoi">{{ marqueNoteOption(o.id, s) }}</sup></template></td>
                    <td class="cout">
                      <div v-for="(l, li) in lignesFormation(idx, idx.formations.get(fid)!)" :key="li" class="ligne">{{ l.cout }}</div>
                      <div v-for="oid in sousFormation(fid)" :key="oid" class="ligne italique">({{ coutOptionPdf(idx.options.get(oid)!) }})</div>
                    </td>
                  </tr>
                </template>
              </tbody>
            </table>

            <template v-if="s.tableau_options && optionsPdf(s).length">
              <div class="entete">
                {{ s.tableau_options.titre }}
                <small v-if="s.tableau_options.sous_titre">({{ s.tableau_options.sous_titre }})</small>
              </div>
              <table class="liste">
                <thead><tr><th>Améliorations</th><th>Unités</th><th class="cout">Coût</th></tr></thead>
                <tbody>
                  <tr v-for="o in optionsPdf(s)" :key="o.id">
                    <td class="nom">{{ nomOption(o) }}<sup v-if="marqueNoteOption(o.id, s)" class="renvoi">{{ marqueNoteOption(o.id, s) }}</sup></td>
                    <td>
                      <div v-for="(l, li) in lignesOption(idx, o)" :key="li" class="ligne"><span v-if="liaisonLigne(o, l.texte, li)" class="ou">{{ liaisonLigne(o, l.texte, li) }}</span> {{ l.texte }}</div>
                    </td>
                    <td class="cout">
                      <div v-for="(l, li) in lignesOption(idx, o)" :key="li" class="ligne">{{ l.cout }}</div>
                    </td>
                  </tr>
                </tbody>
              </table>
            </template>
            <ol v-if="notesSection(s).notes.length" class="notes">
              <li v-for="n in notesSection(s).notes" :key="n.n">
                <span class="numero">{{ n.n }}</span>
                <!-- eslint-disable-next-line vue/no-v-html -- texte échappé par enrichir() -->
                <span v-html="enrichir(n.texte)" />
              </li>
            </ol>
          </div>
        </div>
      </div>
      <div class="pied">{{ numero('liste') }} - {{ pied }}</div>
    </section>

    <!-- Fiches de profils à l'ancienne (optionnelles) : une par unité -->
    <section v-if="opts.profils" class="page">
      <h1 class="titre-liste">Profils d'unité {{ c.codex.nom }}</h1>
      <div class="fiches">
        <table v-for="u in unitesOrdonnees" :key="u.id" class="fiche">
          <thead>
            <tr><th class="fiche-titre" colspan="5">{{ u.nom }}</th></tr>
            <tr class="fiche-entete"><th>Type</th><th>Vitesse</th><th>Blindage</th><th>CC</th><th>FF</th></tr>
          </thead>
          <tbody>
            <tr class="fiche-stats"><td>{{ u.type }}</td><td>{{ u.vitesse ?? '-' }}</td><td>{{ u.blindage ?? '-' }}</td><td>{{ u.cc ?? '-' }}</td><td>{{ u.ff ?? '-' }}</td></tr>
            <tr class="fiche-entete"><th colspan="2">Arme</th><th>Portée</th><th colspan="2">Puissance de feu</th></tr>
            <template v-for="(a, ai) in lignesArmes(u)" :key="ai">
              <tr class="fiche-arme" :class="{ 'arme-suivie': choixArmes(a).length }">
                <td colspan="2">{{ a.nom || '-' }}</td><td>{{ a.portee || '-' }}</td><td colspan="2">{{ a.puissance || '-' }}</td>
              </tr>
              <tr v-if="choixArmes(a).length" class="fiche-arme fiche-choix">
                <td colspan="5">Au choix : <template v-for="(w, wi) in choixArmes(a)" :key="wi"><span v-if="wi"> · </span><span class="arme-nom">{{ w.nom }}</span><template v-if="w.profil"> : {{ w.profil }}</template></template></td>
              </tr>
            </template>
            <tr v-for="(l, li) in complements(u)" :key="`c${li}`" class="fiche-comp">
              <td colspan="5"><strong v-if="l.label">{{ l.label }} : </strong>{{ l.texte }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="pied">{{ numero('profils') }} - {{ pied }}</div>
    </section>

    <!-- Feuille de références (optionnelle) : tous les profils, triés par type -->
    <section v-if="opts.references" class="page">
      <h1 class="titre-liste">Feuille de références {{ c.codex.nom }}</h1>
      <table class="stats">
        <thead>
          <tr><th>Nom</th><th>Type</th><th>Vit</th><th>Bli</th><th>CC</th><th>FF</th><th>Arme</th><th>Portée</th><th>Puissance de feu</th></tr>
        </thead>
        <!-- un tbody par unité : fond alterné, et l'unité n'est jamais coupée entre deux pages -->
        <tbody v-for="u in unitesOrdonnees" :key="u.id" class="unite">
          <template v-for="(a, ai) in lignesArmes(u)" :key="ai">
            <tr :class="{ premiere: ai === 0 }">
              <template v-if="ai === 0">
                <td class="nom" :rowspan="nbLignesUnite(u)">{{ u.nom }}</td>
                <td :rowspan="nbLignesUnite(u)">{{ u.type }}</td>
                <td :rowspan="nbLignesUnite(u)">{{ u.vitesse ?? '-' }}</td>
                <td :rowspan="nbLignesUnite(u)">{{ u.blindage ?? '-' }}</td>
                <td :rowspan="nbLignesUnite(u)">{{ u.cc ?? '-' }}</td>
                <td :rowspan="nbLignesUnite(u)">{{ u.ff ?? '-' }}</td>
              </template>
              <td>{{ a.nom }}</td>
              <td>{{ a.portee }}</td>
              <td>{{ a.puissance }}</td>
            </tr>
            <tr v-if="choixArmes(a).length" class="ligne-choix">
              <td colspan="3">Au choix : <template v-for="(w, wi) in choixArmes(a)" :key="wi"><span v-if="wi"> · </span><span class="arme-nom">{{ w.nom }}</span><template v-if="w.profil"> : {{ w.profil }}</template></template></td>
            </tr>
          </template>
          <tr v-if="complements(u, true).length" class="sous-ligne">
            <td colspan="3"><template v-for="(l, li) in complements(u, true)" :key="li"><br v-if="li && l.label === 'Notes'"><span v-else-if="li"> · </span><span v-if="l.label" class="etiquette">{{ l.label }} : </span>{{ l.texte }}</template></td>
          </tr>
        </tbody>
      </table>
      <div class="pied">{{ numero('references') }} - {{ pied }}</div>
    </section>

    <!-- Liste des abréviations (optionnelle) : commune à tous les codex -->
    <section v-if="opts.abreviations" class="page">
      <h1 class="titre-liste">Liste des abréviations</h1>
      <div class="abreviations">
        <table v-for="g in ABREVIATIONS" :key="g.theme" class="stats">
          <thead><tr><th colspan="2">{{ g.theme }}</th></tr></thead>
          <tbody><tr v-for="[abr, sens] in g.entrees" :key="abr"><td class="nom">{{ abr }}</td><td>{{ sens }}</td></tr></tbody>
        </table>
      </div>
      <div class="pied">{{ numero('abreviations') }} - {{ pied }}</div>
    </section>
  </div>
</template>

<style>
/* la taille de page est injectée par useHead (portrait ou paysage) */
/*
  Le document est sur papier blanc, quel que soit le thème du site.
  `color-scheme` et pas seulement `background` : le script de thème pose la
  classe `dark` sur <html> avant le rendu, donc `color-scheme: dark`, et
  Chromium peint alors la surface de page hors du bloc racine avec son gris
  sombre. À l'impression, cela encadrait les feuilles de noir.
*/
html.print { color-scheme: light; }
html.print, html.print body { background: #fff; color: #111; }

/* À l'écran (aperçu dans le tiroir) : chaque section devient une feuille A4 posée sur un fond neutre. */
@media screen {
  html.print, html.print body { background: #4a4540; }
}
</style>

<style scoped>
.doc { font-family: Arial, Helvetica, sans-serif; font-size: 8.5pt; line-height: 1.35; color: #111; background: #fff; max-width: 186mm; margin: 0 auto; }
.doc.paysage { max-width: 273mm; }

.page { position: relative; break-after: page; padding-bottom: 8mm; }
.page:last-child { break-after: auto; }
.titre { font-size: 24pt; letter-spacing: 1pt; text-transform: uppercase; margin: 0 0 8pt; color: #222; text-shadow: none; }
/* Icône de l'armée : silhouette noire sur le papier, blanche sur une couverture illustrée. */
.titre-bloc { display: flex; align-items: center; gap: 5mm; }
.titre-bloc .titre { margin: 0 0 8pt; }
.titre-logo { width: 14mm; height: 14mm; object-fit: contain; filter: brightness(0); }
.titre-liste { font-size: 13pt; text-transform: uppercase; text-align: center; margin: 0 0 4pt; letter-spacing: .5pt; }
.chapeau { text-align: center; font-size: 8pt; margin: 0 0 8pt; }
.colonnes { column-count: 2; column-gap: 10pt; }
h2 { break-after: avoid; }
.citation { font-style: italic; margin: 0 0 10pt; padding-left: 8pt; border-left: 2px solid var(--accent); font-size: 9pt; }
.citation footer { font-style: normal; font-size: 8pt; margin-top: 3pt; }
h2 { font-size: 10pt; margin: 8pt 0 3pt; }
p { margin: 0 0 5pt; text-align: justify; }
.regle { margin-bottom: 6pt; }
.tableau-md { margin: 0 0 5pt; break-inside: avoid; }
.tableau-md :deep(table) { width: 100%; border-collapse: collapse; font-size: 8pt; }
.tableau-md :deep(th) { background: var(--accent); color: #fff; text-align: left; padding: 1.5pt 3pt; }
.tableau-md :deep(td) { border-bottom: .5pt solid #bbb; padding: 1.5pt 3pt; }
.regle:first-child h2 { margin-top: 0; }
.credits { font-size: 6.5pt; color: #555; margin-top: 12pt; }
.pied { position: absolute; bottom: 0; left: 0; font-size: 7pt; color: #444; }
.bandeau { background: var(--accent); color: #fff; text-align: center; font-weight: 700; font-size: 9pt; padding: 3pt; margin: 8pt 0 4pt; text-transform: uppercase; letter-spacing: .5pt; }
.cote-a-cote { display: grid; grid-template-columns: 1fr 1fr; gap: 8pt; align-items: start; }
.bloc { margin-bottom: 6pt; break-inside: avoid; }
.cote-a-cote { break-inside: avoid; }
.groupe { break-inside: avoid; }
.entete { background: var(--accent); color: #fff; text-align: center; font-weight: 700; font-size: 8.5pt; padding: 2.5pt 4pt; margin: 4pt 0 0; text-transform: uppercase; letter-spacing: .3pt; }
.entete small { display: block; font-weight: 400; text-transform: none; font-style: italic; font-size: 7pt; letter-spacing: 0; }
table.liste { width: 100%; border-collapse: collapse; font-size: 7.6pt; }
table.liste th { text-align: left; font-size: 7.6pt; border-bottom: 1px solid #999; padding: 2pt 4pt; }
table.liste td { padding: 2pt 4pt; border-bottom: 1px dotted #ccc; vertical-align: top; }
table.liste td.nom { font-weight: 600; width: 18%; }
table.liste .cout { text-align: right; white-space: nowrap; width: 1%; }
table.liste th.cout { text-align: right; }
.ligne + .ligne { margin-top: 1pt; }
.ou { font-style: italic; color: #555; }
.italique { font-style: italic; }
.petit { font-size: 7pt; }
.notes { list-style: none; padding: 0; margin: 4pt 0 0; font-size: 7pt; font-style: italic; color: #333; }
.notes li { display: flex; gap: 3pt; margin: 0 0 1.5pt; }
.notes .numero { flex: none; min-width: 7pt; font-weight: 700; font-style: normal; color: var(--accent); }
/* renvoi de note : chiffre en exposant, à la couleur du codex pour le repérer d'un coup d'œil.
   Décalage par `top` et non `vertical-align` : le reset Tailwind (preflight) fixe déjà
   position/vertical-align sur <sup>, et les deux mis ensemble faisaient tomber le chiffre sous la ligne. */
sup.renvoi { position: relative; top: -.45em; vertical-align: baseline; font-size: 70%; font-weight: 700; font-style: normal; color: var(--accent); line-height: 0; margin-left: .5pt; }
/* tableaux d'armes et d'équipements : pleine largeur, lignes alternées pour suivre la ligne à l'œil */
.tableau-regle { margin-top: 8pt; }
.tableau-regle .entete small { margin-top: 1pt; }
table.liste.rayee td { border-bottom: 0; padding-top: 2.5pt; padding-bottom: 2.5pt; }
table.liste.rayee tbody tr:nth-child(odd) td { background: color-mix(in srgb, var(--accent) 10%, #fff); }
table.liste.rayee td.court { white-space: nowrap; }
/* largeurs fixes : les tableaux d'armes d'un même codex gardent leurs colonnes alignées */
table.liste.rayee td.court { width: 9%; }
table.liste.rayee td.court.portee { width: 16%; text-align: center; }
.abreviations { columns: 2; column-gap: 14pt; }
.abreviations table.stats { break-inside: avoid; margin-bottom: 10pt; font-size: 8pt; }
.abreviations td.nom { width: 22%; font-weight: 700; }
table.stats { width: 100%; border-collapse: collapse; font-size: 7pt; }
table.stats th { text-align: left; font-size: 6.8pt; color: #fff; background: var(--accent); padding: 2pt 3pt; }
table.stats td { padding: 1.5pt 3pt; vertical-align: top; }
table.stats tr.premiere td { border-top: 1px solid #bbb; }
table.stats tbody.unite { break-inside: avoid; border-bottom: 1px solid #bbb; }
table.stats tbody.unite:nth-of-type(even) td { background: color-mix(in srgb, var(--accent) 9%, #fff); }
table.stats td.nom { font-weight: 600; }
table.stats tr.sous-ligne td { font-size: 6.6pt; font-style: italic; color: #333; padding-bottom: 2.5pt; }
table.stats tr.sous-ligne .etiquette { font-style: normal; font-weight: 600; }
table.stats tr.ligne-choix td { font-size: 6.2pt; font-style: italic; color: #777; padding-top: 0; }
tr { break-inside: avoid; }

/* Couverture : bloc typographique centré, posé sur l'illustration quand il y en a une. */
.couverture { position: relative; display: flex; flex-direction: column; justify-content: center; align-items: center; text-align: center; min-height: 271mm; }
.doc.paysage .couverture { min-height: 184mm; }
/* l'illustration déborde des marges pour couvrir la feuille entière
   (div et non img : un élément remplacé en position absolue ignore les décalages) */
.couverture-fond { position: absolute; inset: 0; background-position: center; background-size: cover; background-repeat: no-repeat; }
/* en paysage l'illustration (portrait à l'origine) est rognée par le bas : on garde le haut,
   là où se trouve le sujet, plutôt que de couper les têtes */
.doc.paysage .couverture-fond { background-position: center top; }
.couverture-bloc { position: relative; display: flex; flex-direction: column; align-items: center; }
.couverture-bande { width: 90mm; height: 3pt; background: var(--accent); }
.couverture-logo { width: 30mm; height: 30mm; object-fit: contain; filter: brightness(0); margin-bottom: 8pt; }
.couverture-bande.bas { margin-top: 18pt; }
.couverture-sur { font-size: 10pt; letter-spacing: 3pt; text-transform: uppercase; color: #555; margin: 14pt 0 0; }
.couverture-titre { font-size: 40pt; line-height: 1.1; text-transform: uppercase; letter-spacing: 2pt; margin: 6pt 0; color: #222; }
.couverture-sous { font-size: 12pt; text-transform: uppercase; letter-spacing: 1.5pt; color: var(--accent); margin: 0 0 18pt; }
.couverture-citation { font-style: italic; font-size: 10pt; max-width: 120mm; margin: 0 0 18pt; }
.couverture-citation footer { font-style: normal; font-size: 8pt; margin-top: 4pt; color: #555; }
.couverture-version { font-size: 8.5pt; color: #555; margin: 0; }

/* Avec illustration : l'image occupe tout le papier, le bandeau de titre se pose vers le bas.
   Le padding-bas de `.page` est annulé, sinon le cadre de l'image dépasse et l'image est rognée. */
/* page dédiée sans marges : sinon le navigateur rogne l'illustration au niveau des marges */
.couverture.illustree {
  page: couverture;
  justify-content: flex-end;
  background: #111;
  width: 210mm;
  min-height: 297mm;
  margin-left: -12mm;
  padding: 0;
}
.doc.paysage .couverture.illustree { width: 297mm; min-height: 210mm; }
/* voile dégradé : le texte reste lisible sans masquer l'illustration */
.couverture.illustree::after {
  content: '';
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  height: 58%;
  background: linear-gradient(to top, #000 0%, rgba(0, 0, 0, .96) 18%, rgba(0, 0, 0, .86) 34%, rgba(0, 0, 0, .62) 52%, rgba(0, 0, 0, .32) 72%, rgba(0, 0, 0, .1) 88%, rgba(0, 0, 0, 0) 100%);
}
.couverture.illustree .couverture-bloc { z-index: 1; padding: 0 14mm 16mm; color: #fff; }
.couverture.illustree .couverture-bande { width: 110mm; }
.couverture.illustree .couverture-logo { filter: brightness(0) invert(1); }
.couverture.illustree .couverture-sur { color: #e2e2e2; }
.couverture.illustree .couverture-titre { color: #fff; text-shadow: 0 1mm 3mm rgba(0, 0, 0, .8); }
.couverture.illustree .couverture-citation { color: #eee; max-width: 130mm; }
.couverture.illustree .couverture-citation footer,
.couverture.illustree .couverture-version { color: #ccc; }
/* la couleur du codex est souvent trop sombre sur fond noir : on l'éclaircit */
.couverture.illustree .couverture-bande { background: color-mix(in srgb, var(--accent) 35%, #fff); }
.couverture.illustree .couverture-sous { color: color-mix(in srgb, var(--accent) 30%, #fff); }

/* Fiches de profils à l'ancienne */
.fiches { display: grid; grid-template-columns: 1fr; gap: 6pt; }
.doc.paysage .fiches { grid-template-columns: 1fr 1fr; }
table.fiche { width: 100%; border-collapse: collapse; border: 1pt solid #333; break-inside: avoid; font-size: 7.2pt; }
.fiche-titre { background: var(--accent); color: #fff; text-align: center; text-transform: uppercase; letter-spacing: .5pt; font-size: 8.5pt; padding: 2.5pt; }
table.fiche .fiche-entete th { background: #eee; color: #111; text-align: center; font-size: 6.8pt; border-bottom: 1px solid #bbb; border-top: 1px solid #bbb; padding: 1.5pt 3pt; }
table.fiche td { padding: 1.5pt 3pt; vertical-align: top; }
.fiche-stats td { text-align: center; font-weight: 600; }
.fiche-arme td { border-bottom: 1px dotted #ddd; }
.fiche-arme td:nth-child(2) { text-align: center; width: 22%; }
.fiche-arme td:first-child { width: 38%; }
.fiche-comp td { font-size: 6.8pt; font-style: italic; border-top: 1px solid #eee; }
/* armes au choix sous une ligne générique : gris, discret, ce n'est pas l'armement du titan mais son menu */
.fiche-arme.arme-suivie td { border-bottom: 0; }
.fiche-choix td { font-size: 6.2pt; font-style: italic; color: #777; padding-top: 0; }
.fiche-choix .arme-nom, table.stats tr.ligne-choix .arme-nom { font-style: normal; color: #444; }
.fiche-comp strong { font-style: normal; }
/* Aperçu écran : feuilles séparées, au format réel, pour juger de la mise en page. */
@media screen {
  .doc, .doc.paysage { max-width: none; background: transparent; display: flex; flex-direction: column; align-items: safe center; gap: 6mm; padding: 6mm 4mm; }
  /* box-sizing: border-box, donc la feuille mesure bien un A4 marges comprises */
  .doc .page { width: 210mm; min-height: 297mm; background: #fff; padding: 12mm 12mm 14mm; box-shadow: 0 1mm 4mm rgba(0, 0, 0, .45); }
  .doc.paysage .page { width: 297mm; min-height: 210mm; }
  /* la couverture illustrée est une page sans marges : à l'écran elle garde la largeur des autres feuilles */
  .doc .couverture.illustree { width: 210mm; min-height: 297mm; margin-left: 0; padding: 0; overflow: hidden; }
  .doc.paysage .couverture.illustree { width: 297mm; min-height: 210mm; }
}

/* L'échelle d'écran ne vaut que pour l'aperçu : sur le papier la feuille reprend sa taille. */
@media print {
  .doc { zoom: 1 !important; }
}
</style>
