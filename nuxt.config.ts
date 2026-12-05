// https://nuxt.com/docs/api/configuration/nuxt-config

// URL publique du site. Chaque environnement la fixe via NUXT_PUBLIC_SITE_URL
// (prod : www.epicarmageddon.fr, staging : staging.epicarmageddon.fr). Sans la
// variable on retombe sur la prod.
const URL_PROD = 'https://www.epicarmageddon.fr'
const siteUrl = process.env.NUXT_PUBLIC_SITE_URL || URL_PROD

// Seule la prod est indexable. Le staging et les previews Vercel servent le
// même contenu : les laisser aux moteurs créerait du duplicate face au site
// public. Le test porte sur les deux : un staging pointé par erreur sur l'URL
// de prod reste bloqué par VERCEL_ENV.
const indexable = siteUrl === URL_PROD && (process.env.VERCEL_ENV ?? 'production') === 'production'

// Pages publiques servies depuis le cache de l'edge Vercel (ISR) : la fonction
// serveur n'est plus invoquée, donc plus de démarrage à froid de 3 s sur un
// site à faible trafic. Le contenu vient de Supabase et peut donc avoir jusqu'à
// 10 min de retard ; passé ce délai Vercel sert quand même la version en cache
// et régénère en arrière-plan, personne n'attend.
// Exclus : /admin, /compte, /connexion, /builder et /codex/{slug}/imprimer (la
// page que Chromium imprime doit refléter l'état demandé, brouillon ou version
// précise, pas un rendu mis en cache).
const PAGES_EN_CACHE = [
  '/',
  '/armees',
  '/armees/**',
  '/codex',
  '/codex-beta',
  '/epic-30k',
  '/regles',
  '/outils',
  '/evenements',
  '/communaute',
  '/conditions',
  '/confidentialite',
]

// L'ISR n'existe que sur Vercel. Ailleurs (dev, build local) Nitro le traduit
// en cache disque dont les clés se chevauchent : `/` écrit le fichier
// .nuxt/cache/nuxt/payload, `/codex` veut ensuite écrire dans un dossier du
// même nom, et toutes les pages concernées répondent 500. On ne pose donc les
// règles que pour la plateforme qui les implémente vraiment.
const surVercel = !!process.env.VERCEL || process.env.NITRO_PRESET === 'vercel'
const reglesCache = surVercel
  ? Object.fromEntries(PAGES_EN_CACHE.map(route => [route, { isr: 600 }]))
  : {}

export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: true },
  modules: ['@nuxtjs/tailwindcss', '@nuxtjs/sitemap', '@nuxtjs/supabase', '@vercel/analytics'],
  supabase: {
    url: process.env.SUPABASE_URL,
    key: process.env.SUPABASE_ANON_KEY,
    // Aucune redirection globale : par défaut le module renvoie TOUT le site
    // vers /login. Les accès protégés passent par app/middleware.
    redirect: false,
    // nos types sont écrits à la main dans app/types/database.ts, pas générés
    types: false,
    // Sans ça le client demande le lien en PKCE : le jeton n'est alors
    // vérifiable que dans le navigateur qui l'a demandé, et un lien ouvert
    // depuis le téléphone échoue.
    clientOptions: { auth: { flowType: 'implicit' } },
  },
  site: {
    url: siteUrl,
    name: 'Epic Armageddon FR',
    indexable,
  },
  sitemap: {
    exclude: ['/admin/**', '/compte', '/connexion/**'],
  },
  tailwindcss: {
    cssPath: '~/assets/css/main.css',
  },
  routeRules: {
    // la session se construit dans le navigateur au retour du lien de connexion
    '/connexion/retour': { ssr: false },
    // /codex-test était l'URL de la maquette : des liens et des aperçus PDF
    // pointent encore dessus, la redirection permanente les rattrape.
    '/codex-test': { redirect: { to: '/codex', statusCode: 301 } },
    '/codex-test/**': { redirect: { to: '/codex/**', statusCode: 301 } },
    ...reglesCache,
    // Hors prod, l'en-tête couvre ce que robots.txt ne couvre pas :
    // PDF générés, sitemap, pages déjà connues d'un moteur.
    ...(indexable ? {} : { '/**': { headers: { 'X-Robots-Tag': 'noindex, nofollow' } } }),
  },
  hooks: {
    'nitro:init'(nitro) {
      // Pour chaque route en ISR, Nuxt ajoute une règle sur sa charge utile,
      // `{route}/_payload.json`. À la racine cela donne `//_payload.json`, que
      // le préréglage Vercel résout ensuite en chemin absolu : le build meurt
      // sur « EROFS: read-only file system, symlink … -> /_payload.json-isr ».
      // On renomme la règle une fois que Nuxt a fini de les poser.
      nitro.hooks.hook('rollup:before', () => {
        const regles = nitro.options.routeRules
        if (regles['//_payload.json']) {
          regles['/_payload.json'] = regles['//_payload.json']!
          delete regles['//_payload.json']
        }
      })
    },
  },
  nitro: {
    // Codex YAML (source de vérité) embarqués dans le serveur
    serverAssets: [{ baseName: 'codex', dir: '../content/codex' }],
    // Génération de PDF : au premier appel la fonction télécharge Chromium
    // (67 Mo) puis le démarre, ce qui dépasse largement la limite par défaut.
    vercel: { functions: { maxDuration: 60 } },
  },
  app: {
    head: {
      htmlAttrs: { lang: 'fr' },
      script: [
        // Pose le thème avant le premier rendu : sans ça la page s'affiche
        // d'abord dans le thème par défaut puis saute. Le choix est dans le
        // navigateur (localStorage) et non dans un cookie, pour que la réponse
        // du serveur reste la même pour tout le monde. Sans choix enregistré,
        // sans JS, ou dans le Chromium qui imprime les PDF : thème sombre.
        { innerHTML: "try{if(localStorage.theme!=='clair')document.documentElement.classList.add('dark')}catch(e){document.documentElement.classList.add('dark')}", tagPosition: 'head' },
      ],
      titleTemplate: '%s — Epic Armageddon FR',
      meta: [
        { charset: 'utf-8' },
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        { name: 'description', content: 'Communauté française Epic Armageddon — Codex d\'armées, règles, FAQ, événements et outils pour le jeu de figurines Epic à l\'échelle 6mm.' },
        { property: 'og:site_name', content: 'Epic Armageddon FR' },
        { property: 'og:type', content: 'website' },
        { property: 'og:locale', content: 'fr_FR' },
        { name: 'twitter:card', content: 'summary_large_image' },
      ],
      link: [
        { rel: 'icon', type: 'image/png', href: '/favicon.png' },
        { rel: 'preconnect', href: 'https://fonts.googleapis.com' },
        { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossorigin: '' },
        {
          rel: 'stylesheet',
          href: 'https://fonts.googleapis.com/css2?family=Black+Ops+One&family=Inter:wght@400;500;600;700&family=Oswald:wght@400;500;600;700&display=swap',
        },
      ],
    },
  },
  runtimeConfig: {
    supabaseUrl: process.env.SUPABASE_URL,
    supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
    r2AccountId: process.env.R2_ACCOUNT_ID,
    r2AccessKeyId: process.env.R2_ACCESS_KEY_ID,
    r2SecretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
    r2BucketName: process.env.R2_BUCKET_NAME,
    // Surcharge facultative de l'archive Chromium des PDF. Par défaut elle est
    // servie par R2, à côté des PDF (voir server/utils/codex-pdf.ts).
    chromiumPackUrl: process.env.CHROMIUM_PACK_URL,
    public: {
      // Démo locale uniquement : contourne la connexion admin pour les écrans Codex (jamais actif en build de prod)
      codexDemoSansAuth: process.env.CODEX_DEMO_SANS_AUTH === '1',
      r2PublicUrl: process.env.R2_PUBLIC_URL,
      siteUrl,
      indexable,
      // Version de l'app, pour repérer un ancien lien de preview Vercel (figé sur un vieux commit).
      // `brancheUrl` : alias qui suit toujours le dernier déploiement de la branche.
      build: {
        commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? '',
        date: new Date().toISOString(),
        brancheUrl: process.env.VERCEL_BRANCH_URL ? `https://${process.env.VERCEL_BRANCH_URL}` : '',
      },
    },
  },
})
