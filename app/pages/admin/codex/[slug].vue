<script setup lang="ts">
import type { CodexInput } from '~~/shared/codex/schema'
import { problemesCodex, type OngletCodex, type Probleme } from '~~/shared/codex/problemes'
import { changementsCodex, annulerChangement } from '~~/shared/codex/changements'
import { CLE_BROUILLON } from '~/composables/useBrouillonCodex'

definePageMeta({ layout: 'admin', middleware: 'admin' })

const route = useRoute()
const slug = route.params.slug as string
const api = useAdminApi()

const brouillon = ref<CodexInput | null>(null)
const versions = ref<Array<{ version?: string; changelog?: string; publie?: string; pdf_url?: string }>>([])
const existe = ref(false)
const chargement = ref(true)
const pret = ref(false)
/** dernier état enregistré (ou chargé), pour ne pas créer de brouillon sans changement réel */
let dernierEtat = ''
const erreurChargement = ref('')
const onglet = ref<OngletCodex | 'texte' | 'changements' | 'apercu'>('liste')
/** Version publiée (ou YAML de départ) que le brouillon modifie. */
const reference = ref<{ data: CodexInput | null; version?: string }>({ data: null })
const sauvegarde = ref<'propre' | 'modifie' | 'encours' | 'ok'>('propre')
const problemes = ref<Probleme[]>([])
const afficherProblemes = ref(false)
const modalePublier = ref(false)
const publication = ref({ version: '', changelog: '', nouveaute: false, encours: false, erreur: '' })
/** listes de test en échec à la dernière tentative de publication */
const echecsTests = ref<Array<{ nom: string; raison: string }>>([])
/**
 * Retire une liste de test du brouillon. Ces listes viennent de la transcription
 * d'origine : quand le codex change exprès (améliorations fusionnées, renommées),
 * elles visent des éléments qui n'existent plus, et rien d'autre ne permet de les ôter.
 */
function retirerListeTest(nom: string) {
  if (!brouillon.value) return
  if (!confirm(`Retirer la liste de test « ${nom} » ? Elle ne sera plus rejouée à la publication.`)) return
  const i = brouillon.value.listes_test?.findIndex((t) => t.nom === nom) ?? -1
  if (i >= 0) brouillon.value.listes_test!.splice(i, 1)
  echecsTests.value = echecsTests.value.filter((e) => e.nom !== nom)
}
const apercuCle = ref(0)
const visionneuse = ref(false)
/** Publier recharge la page : le compte rendu doit survivre au rechargement pour être lu. */
const CLE_AVIS = 'codex:avis-publication'
const avis = ref('')

provide(CLE_BROUILLON, brouillon as Ref<CodexInput>)

onMounted(async () => {
  try { const a = sessionStorage.getItem(CLE_AVIS); if (a) { avis.value = a; sessionStorage.removeItem(CLE_AVIS) } } catch { /* stockage indisponible */ }
  try {
    const r = await api.get<{ data: CodexInput; existe: boolean; versions: typeof versions.value; reference: typeof reference.value }>(`/api/admin/codex/${slug}/brouillon`)
    brouillon.value = r.data
    reference.value = r.reference
    dernierEtat = JSON.stringify(r.data)
    existe.value = r.existe
    versions.value = r.versions
    problemes.value = verifier()
    await nextTick()
    pret.value = true
  } catch (e) {
    erreurChargement.value = (e as { data?: { message?: string } }).data?.message ?? (e as Error).message
  } finally {
    chargement.value = false
  }
})

/** Validation locale immédiate (mêmes règles que le serveur). */
function verifier(): Probleme[] {
  return brouillon.value ? problemesCodex(brouillon.value) : []
}

/**
 * Valeurs que cette version de l'app ne connaît pas : le codex a été enregistré par une
 * version plus récente. Typiquement un ancien lien de preview Vercel, figé sur un vieux commit.
 */
const inconnus = computed(() => [...new Set(problemes.value.map((p) => p.inconnu).filter((x): x is string => !!x))])
const build = useRuntimeConfig().public.build as { commit: string; date: string; brancheUrl: string }

const changements = computed(() => (brouillon.value && reference.value.data ? changementsCodex(reference.value.data, brouillon.value) : []))

let minuteur: ReturnType<typeof setTimeout> | undefined
watch(brouillon, () => {
  if (!pret.value) return
  if (JSON.stringify(brouillon.value) === dernierEtat) return
  sauvegarde.value = 'modifie'
  problemes.value = verifier()
  clearTimeout(minuteur)
  minuteur = setTimeout(enregistrer, 1200)
}, { deep: true })

async function enregistrer() {
  if (!brouillon.value) return
  sauvegarde.value = 'encours'
  try {
    const r = await api.put<{ problemes: Probleme[] }>(`/api/admin/codex/${slug}/brouillon`, brouillon.value)
    problemes.value = r.problemes
    dernierEtat = JSON.stringify(brouillon.value)
    existe.value = true
    sauvegarde.value = 'ok'
    apercuCle.value++
  } catch (e) {
    sauvegarde.value = 'modifie'
    alert((e as { data?: { message?: string } }).data?.message ?? 'Enregistrement impossible')
  }
}

/** Remet un seul élément comme dans la version publiée, sans toucher au reste du brouillon. */
function annuler(cle: string) {
  const c = changements.value.find((x) => x.cle === cle)
  if (!c || !brouillon.value || !reference.value.data) return
  const quoi = c.statut === 'ajoute' ? 'Retirer cet ajout' : c.statut === 'supprime' ? 'Rétablir cet élément supprimé' : 'Remettre cet élément comme dans la version publiée'
  if (!confirm(`${quoi} (${c.libelle.toLowerCase()} « ${c.nom} ») ? Les autres changements du brouillon sont conservés.`)) return
  annulerChangement(reference.value.data, brouillon.value, cle)
}

async function abandonner() {
  if (!confirm('Abandonner le brouillon et revenir à la version publiée ?')) return
  await api.del(`/api/admin/codex/${slug}/brouillon`)
  location.reload()
}

function ouvrirPublier() {
  const v = brouillon.value?.codex.version ?? '1.0'
  const parts = v.split('.').map((x) => parseInt(x, 10))
  publication.value = { version: parts.every((x) => !isNaN(x)) ? [...parts.slice(0, -1), (parts[parts.length - 1] ?? 0) + 1].join('.') : v, changelog: '', nouveaute: false, encours: false, erreur: '' }
  echecsTests.value = []
  modalePublier.value = true
}
async function publier() {
  publication.value.encours = true
  publication.value.erreur = ''
  echecsTests.value = []
  try {
    clearTimeout(minuteur)
    await enregistrer()
    // `pdf` vaut null quand le PDF de la version n'a pas pu être déposé : la publication
    // tient quand même, mais personne ne le saurait sans le dire ici.
    const r = await api.post<{ version: string; pdf: string | null }>(`/api/admin/codex/${slug}/publier`, { version: publication.value.version, changelog: publication.value.changelog, nouveaute: publication.value.nouveaute })
    try {
      sessionStorage.setItem(CLE_AVIS, r.pdf
        ? `Publié en v${r.version}. Le PDF de cette version est figé.`
        : `Publié en v${r.version}, mais son PDF n'a pas pu être figé : il sera composé à la demande, à chaque téléchargement.`)
    } catch { /* stockage indisponible */ }
    modalePublier.value = false
    location.reload()
  } catch (e) {
    const d = (e as { data?: { message?: string; data?: { echecs?: Array<{ nom: string; raison: string }> } } }).data
    echecsTests.value = d?.data?.echecs ?? []
    publication.value.erreur = echecsTests.value.length ? '' : d?.message ?? (e as Error).message
  } finally {
    publication.value.encours = false
  }
}

const onglets = [
  { id: 'armee', label: 'Armée' },
  { id: 'unites', label: 'Unités' },
  { id: 'liste', label: "Liste d'armée" },
  { id: 'options', label: 'Améliorations' },
  { id: 'texte', label: 'Texte du PDF' },
  { id: 'changements', label: 'Changements' },
  { id: 'apercu', label: 'Aperçu' },
] as const
const apercuUrl = computed(() => `/codex/${slug}/imprimer?brouillon=1&v=${apercuCle.value}`)
</script>

<template>
  <div>
    <div v-if="chargement" class="py-20 text-center text-gray-500">Chargement…</div>
    <div v-else-if="erreurChargement" class="rounded-lg border border-red-500/30 bg-red-500/10 p-6 text-red-200">{{ erreurChargement }}</div>

    <template v-else-if="brouillon">
      <!-- En-tête -->
      <div class="mb-5 flex flex-wrap items-start justify-between gap-4">
        <div>
          <NuxtLink to="/admin" class="text-xs uppercase tracking-widest text-gold hover:underline">← Armées</NuxtLink>
          <h1 class="mt-1 flex items-center gap-3 font-heading text-3xl font-bold text-white">
            <span class="inline-block h-4 w-4 rounded-full border border-white/20" :style="{ background: brouillon.codex.couleur ?? '#8a6d3b' }" />
            {{ brouillon.codex.nom }}
            <span class="text-base font-normal text-gray-500">brouillon · {{ versions.length ? `publié en v${versions[versions.length - 1]?.version}` : 'jamais publié' }}</span>
          </h1>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <AdminCodexGuide volet="recettes" />
          <button type="button" class="rounded-md border border-gold/30 px-3 py-1.5 text-sm text-gold hover:bg-gold/10" @click="visionneuse = true">Aperçu PDF</button>
          <span class="text-xs" :class="{ 'text-gray-500': sauvegarde === 'propre', 'text-amber-300': sauvegarde === 'modifie' || sauvegarde === 'encours', 'text-emerald-300': sauvegarde === 'ok' }">
            {{ sauvegarde === 'encours' ? 'Enregistrement…' : sauvegarde === 'ok' ? 'Brouillon enregistré' : sauvegarde === 'modifie' ? 'Modifications non enregistrées' : existe ? 'Brouillon en cours' : 'Aucune modification' }}
          </span>
          <button type="button" class="rounded-md border px-3 py-1.5 text-sm" :class="problemes.length ? 'border-red-400/40 text-red-300 hover:bg-red-500/10' : 'border-emerald-400/30 text-emerald-300'" @click="afficherProblemes = !afficherProblemes">
            {{ problemes.length ? `${problemes.length} problème(s)` : '✓ Cohérent' }}
          </button>
          <button v-if="existe" type="button" class="rounded-md border border-white/10 px-3 py-1.5 text-sm text-gray-300 hover:bg-white/5" @click="abandonner">Abandonner le brouillon</button>
          <button type="button" class="rounded-md bg-gold px-4 py-1.5 text-sm font-semibold text-surface hover:bg-gold-light disabled:opacity-40" :disabled="problemes.length > 0" :title="problemes.length ? 'Corrige les problèmes avant de publier' : ''" @click="ouvrirPublier">Publier…</button>
        </div>
      </div>

      <div v-if="avis" class="mb-5 flex items-start justify-between gap-4 rounded-lg border border-emerald-400/30 bg-emerald-500/10 p-4 text-sm text-emerald-200">
        <p>{{ avis }}</p>
        <button type="button" class="text-emerald-300/70 hover:text-emerald-200" @click="avis = ''">✕</button>
      </div>

      <div v-if="inconnus.length" class="mb-5 rounded-lg border border-amber-400/40 bg-amber-500/10 p-4 text-sm text-amber-100">
        <p class="font-semibold">Cette version de l'app est trop ancienne pour ce codex</p>
        <p class="mt-1">
          Il utilise des réglages ajoutés depuis ({{ inconnus.map((x) => `« ${x} »`).join(', ') }}). Rien n'est cassé dans le codex :
          tu ouvres sans doute un ancien lien de l'app, figé sur une version précédente. Ouvre la dernière version, puis reviens sur cette page.
        </p>
        <p class="mt-2 flex flex-wrap items-center gap-3 text-xs text-amber-200/70">
          <a v-if="build.brancheUrl" :href="`${build.brancheUrl}/admin/codex/${slug}`" class="rounded-md border border-amber-300/40 px-3 py-1 text-sm text-amber-100 hover:bg-amber-400/10">Ouvrir la dernière version</a>
          <span v-if="build.commit">Version de l'app ouverte : {{ build.commit }}, du {{ new Date(build.date).toLocaleDateString('fr-FR') }}</span>
        </p>
      </div>

      <div v-if="afficherProblemes && problemes.length" class="mb-5 rounded-lg border border-red-400/30 bg-red-500/10 p-4 text-sm text-red-200">
        <p class="mb-2 text-xs uppercase tracking-wider">À corriger avant publication</p>
        <ul class="space-y-1">
          <li v-for="(p, i) in problemes" :key="i">
            <span class="font-medium text-red-100">{{ p.lieu }}</span> : {{ p.message }}
            <button v-if="p.onglet && p.onglet !== onglet" type="button" class="ml-1 text-xs text-red-300/80 underline hover:text-red-100" @click="onglet = p.onglet">aller à l'onglet</button>
          </li>
        </ul>
      </div>

      <!-- Onglets -->
      <div class="mb-5 flex gap-1 border-b border-gold/10">
        <button v-for="o in onglets" :key="o.id" type="button" class="-mb-px rounded-t-md px-4 py-2 text-sm font-medium" :class="onglet === o.id ? 'border border-gold/20 border-b-surface bg-surface text-gold' : 'text-gray-400 hover:text-gray-200'" @click="onglet = o.id">
          {{ o.label }}
          <span v-if="o.id === 'unites'" class="ml-1 text-xs text-gray-500">{{ brouillon.unites.length }}</span>
          <span v-else-if="o.id === 'liste'" class="ml-1 text-xs text-gray-500">{{ brouillon.formations.length }}</span>
          <span v-else-if="o.id === 'options'" class="ml-1 text-xs text-gray-500">{{ brouillon.options?.length ?? 0 }}</span>
          <span v-else-if="o.id === 'changements' && changements.length" class="ml-1 rounded-full bg-amber-400/15 px-1.5 text-xs text-amber-300">{{ changements.length }}</span>
        </button>
      </div>

      <AdminCodexOngletArmee v-if="onglet === 'armee'" />
      <AdminCodexOngletUnites v-else-if="onglet === 'unites'" />
      <AdminCodexOngletListe v-else-if="onglet === 'liste'" />
      <AdminCodexOngletOptions v-else-if="onglet === 'options'" />
      <AdminCodexOngletTextePdf v-else-if="onglet === 'texte'" />
      <AdminCodexOngletChangements v-else-if="onglet === 'changements'" :changements="changements" :version="reference.version" @aller="onglet = $event" @annuler="annuler" />
      <div v-else class="space-y-4">
        <div class="flex flex-wrap items-center gap-3 text-sm">
          <p class="text-gray-400">Aperçu du brouillon, régénéré à chaque enregistrement.</p>
          <button type="button" class="rounded-md border border-gold/40 px-3 py-1.5 text-gold hover:bg-gold/10" @click="visionneuse = true">Ouvrir en grand</button>
          <a :href="`/api/codex/${slug}/pdf?brouillon=1`" target="_blank" class="rounded-md border border-white/10 px-3 py-1.5 text-gray-200 hover:bg-white/5">Télécharger le PDF du brouillon</a>
          <a :href="`/builder/${slug}?brouillon=1`" target="_blank" class="rounded-md border border-white/10 px-3 py-1.5 text-gray-200 hover:bg-white/5">Tester dans la construction d'armée</a>
        </div>
        <iframe :key="apercuCle" :src="apercuUrl" class="h-[80vh] w-full rounded-lg border border-gold/10 bg-[#fff]" />
      </div>

      <CodexVisionneusePdf v-model="visionneuse" :slug="slug" :nom="brouillon.codex.nom" brouillon :version="apercuCle" />

      <!-- Versions -->
      <div v-if="versions.length && onglet === 'armee'" class="mt-6 rounded-lg border border-gold/10 bg-surface-light p-5">
        <h3 class="mb-2 font-heading text-base font-semibold text-gold">Versions publiées</h3>
        <ul class="divide-y divide-white/5 text-sm">
          <li v-for="v in [...versions].reverse()" :key="v.publie" class="flex gap-4 py-1.5">
            <span class="w-16 font-semibold text-gray-200">v{{ v.version }}</span>
            <span class="w-40 shrink-0 text-gray-500">{{ v.publie ? new Date(v.publie).toLocaleString('fr-FR') : '' }}</span>
            <span class="flex-1 text-gray-300">{{ v.changelog }}</span>
            <!-- figé au moment de la publication, sinon composé à la demande -->
            <a :href="v.pdf_url ?? `/api/codex/${slug}/pdf?version=${encodeURIComponent(v.version ?? '')}`" target="_blank" class="shrink-0 text-xs text-gold hover:underline">{{ v.pdf_url ? 'PDF' : 'PDF (à la demande)' }}</a>
          </li>
        </ul>
      </div>

      <!-- Modale publier -->
      <div v-if="modalePublier" class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" @click.self="modalePublier = false">
        <div class="w-full max-w-md rounded-lg border border-gold/20 bg-surface-light p-6">
          <h2 class="font-heading text-xl font-bold text-white">Publier {{ brouillon.codex.nom }}</h2>
          <p class="mt-1 text-sm text-gray-400">Le brouillon est validé, ses listes de test sont rejouées, puis il devient la version publique. Le PDF de cette version est composé et conservé tel quel dans l'historique.</p>
          <p class="mt-3 text-sm text-gray-300">
            {{ changements.length ? `${changements.length} élément(s) modifié(s)${reference.version ? ` depuis la v${reference.version}` : ''}.` : 'Aucun changement détecté.' }}
            <button v-if="changements.length" type="button" class="text-gold hover:underline" @click="modalePublier = false; onglet = 'changements'">Relire les changements</button>
          </p>
          <label class="mt-4 flex flex-col gap-1 text-xs text-gray-400">Numéro de version<input v-model="publication.version" class="rounded-md border border-white/10 bg-surface px-3 py-1.5 text-sm text-gray-100"></label>
          <!-- Obligatoire : ce texte suit la version dans l'historique public, et il
               est ce que les joueurs lisent pour savoir ce qui change chez eux. -->
          <label class="mt-3 flex flex-col gap-1 text-xs text-gray-400">Explications de la mise à jour<textarea v-model="publication.changelog" rows="3" class="rounded-md border border-white/10 bg-surface px-3 py-1.5 text-sm text-gray-100" placeholder="Ce qui change pour le joueur : corrections de points, ajout d'unités…" /><span class="text-gray-500">Affiché aux joueurs dans l'historique des versions.</span></label>
          <!-- Décochée par défaut : une retouche de pagination ou une coquille ne doit
               pas allumer le badge « New » sur la liste des armées et l'accueil. -->
          <label class="mt-3 flex items-start gap-2 text-sm text-gray-200"><input v-model="publication.nouveaute" type="checkbox" class="mt-0.5 accent-gold"><span>Nouveauté pour les joueurs<span class="block text-xs text-gray-500">Affiche le badge « New » pendant trois mois et met l'armée en avant sur l'accueil. À laisser décoché pour une correction de mise en page ou une coquille.</span></span></label>
          <div v-if="echecsTests.length" class="mt-3 rounded border border-red-400/30 bg-red-500/10 p-3 text-xs text-red-200">
            <p class="font-semibold">Listes de test en échec</p>
            <p class="mt-1 text-red-200/80">Ces listes de contrôle viennent de la transcription du codex. Si le codex a changé exprès (amélioration fusionnée ou renommée), retire celles qui ne correspondent plus, puis publie.</p>
            <div v-for="t in echecsTests" :key="t.nom" class="mt-2 flex items-start gap-2 border-t border-red-400/20 pt-2">
              <p class="flex-1"><span class="font-semibold">« {{ t.nom }} »</span> {{ t.raison }}</p>
              <button type="button" class="shrink-0 rounded border border-red-300/40 px-2 py-0.5 text-[11px] text-red-100 hover:bg-red-500/20" @click="retirerListeTest(t.nom)">Retirer</button>
            </div>
          </div>
          <pre v-if="publication.erreur" class="mt-3 whitespace-pre-wrap rounded border border-red-400/30 bg-red-500/10 p-3 text-xs text-red-200">{{ publication.erreur }}</pre>
          <div class="mt-5 flex justify-end gap-2">
            <button type="button" class="rounded-md border border-white/10 px-3 py-1.5 text-sm text-gray-300" @click="modalePublier = false">Annuler</button>
            <button type="button" class="rounded-md bg-gold px-4 py-1.5 text-sm font-semibold text-surface hover:bg-gold-light disabled:opacity-50" :disabled="publication.encours || !publication.version.trim() || !publication.changelog.trim()" @click="publier">{{ publication.encours ? 'Publication…' : 'Publier' }}</button>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>
