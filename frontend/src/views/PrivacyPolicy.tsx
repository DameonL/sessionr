"use client";

import Link from '@/utils/routerCompat'
import { usePageMeta } from '../hooks/usePageMeta'

const EFFECTIVE_DATE = 'December 3, 2026'

/** Public Privacy Policy page: /privacy */
export function PrivacyPolicy() {
  usePageMeta({
    title: 'Privacy Policy',
    description:
      'Privacy Policy for sessionr (sessionr.org): what account data is stored, how microphone and camera access stay on your device, offline PWA storage, and how to contact us.',
    canonicalPath: '/privacy',
  })

  return (
    <section>
      <article className="card" style={{ padding: '1.75rem', maxWidth: '52rem', margin: '0 auto', lineHeight: 1.65 }}>
        <h1 style={{ marginTop: 0, marginBottom: '0.35rem' }}>Privacy Policy</h1>
        <p className="tune-meta" style={{ marginTop: 0, marginBottom: '1.5rem' }}>
          Effective date: {EFFECTIVE_DATE} · Applies to{' '}
          <a href="https://sessionr.org">sessionr.org</a>
        </p>

        <p>
          <strong>sessionr</strong> is a mobile-first web application and Progressive Web App (PWA) for
          traditional musicians. You can browse the tune library, play ABC notation, identify tunes by
          microphone, use the ear, interval, and fretboard practice tools, and view public session groups
          without creating an account. This policy explains what data is processed when you use sessionr
          and the choices you have.
        </p>

        <h2 style={{ marginTop: '1.75rem', fontSize: '1.15rem' }}>1. Information We Collect and Store</h2>
        <p>When you choose to sign in or contribute content, sessionr stores the following information:</p>
        <ul style={{ paddingLeft: '1.25rem', margin: '0.5rem 0 1rem' }}>
          <li>
            <strong>Account &amp; authentication details:</strong> Sign-in is handled through Microsoft Entra
            External ID. When you sign in, sessionr receives your unique user identifier, display name, and
            email address from your identity token to create and maintain your account.
          </li>
          <li>
            <strong>Profile details:</strong> Optional information you add to your profile, such as a
            username, display name, bio, location, and instruments.
          </li>
          <li>
            <strong>Repertoire, sets &amp; practice activity:</strong> Tunes in your personal repertoire,
            custom ABC settings, practice logs, practice streaks, badges, interval-training round counts,
            medley sets, friend connections, and group memberships or session RSVPs.
          </li>
          <li>
            <strong>Community &amp; group contributions:</strong> Tunes, ABC settings, setting votes, and
            group updates or schedules you submit.
          </li>
        </ul>

        <h2 style={{ marginTop: '1.75rem', fontSize: '1.15rem' }}>2. Public vs. Private Visibility</h2>
        <ul style={{ paddingLeft: '1.25rem', margin: '0.5rem 0 1rem' }}>
          <li>
            <strong>Profile visibility:</strong> On your{' '}
            <Link href="/profile" prefetch={false}>Profile</Link> page, you can toggle{' '}
            <em>Make my profile public</em>. When set to private, your public profile page, personal tunes,
            sets, and badges are hidden from public view. Your display name and group contributions remain
            visible to fellow members of groups you belong to.
          </li>
          <li>
            <strong>Groups &amp; community tunes:</strong> Group administrators can mark a session group as
            private so it is visible only to members and excluded from public sitemaps. Public groups, public
            sets, and tunes in the global library are publicly readable and may be indexed by search engines.
          </li>
        </ul>

        <h2 style={{ marginTop: '1.75rem', fontSize: '1.15rem' }}>3. Microphone &amp; Camera Permissions</h2>
        <ul style={{ paddingLeft: '1.25rem', margin: '0.5rem 0 1rem' }}>
          <li>
            <strong>Microphone (Tune Identifier):</strong> When you start listening on the{' '}
            <Link href="/identify" prefetch={false}>Tune Identifier</Link>, audio is captured into a temporary
            buffer and pitch-analyzed entirely in your browser. <strong>Raw audio never leaves your device.</strong>{' '}
            Only the extracted sequence of musical note numbers is sent to our API to match melodies against
            the tune library.
          </li>
          <li>
            <strong>Camera (Friend QR Scanner):</strong> If you open the QR code scanner in camera mode to add
            a friend, video frames are decoded locally in your browser and are never uploaded or stored.
          </li>
        </ul>

        <h2 style={{ marginTop: '1.75rem', fontSize: '1.15rem' }}>4. Cookies, Local Storage &amp; Offline Caching</h2>
        <p>
          sessionr does <strong>not</strong> use third-party advertising cookies or third-party behavioral
          analytics trackers. Browser storage is used strictly to run the app and support offline use:
        </p>
        <ul style={{ paddingLeft: '1.25rem', margin: '0.5rem 0 1rem' }}>
          <li>
            <strong>Authentication session storage:</strong> The Microsoft Authentication Library (MSAL) stores
            tokens and account metadata in <code>localStorage</code> and sets a browser-session cookie (
            <code>msal.cache.encryption</code>) to protect the local token cache (this cookie expires when
            your browser closes). sessionr also keeps a local startup auth snapshot in{' '}
            <code>localStorage</code> and temporary return-URL / re-auth guards in{' '}
            <code>sessionStorage</code>. Signing out clears the auth snapshot.
          </li>
          <li>
            <strong>App preferences &amp; practice state:</strong> Your theme choice, playback/metronome/band
            preferences, and local ear, interval, and fretboard trainer settings or drill history are saved in{' '}
            <code>localStorage</code>.
          </li>
          <li>
            <strong>Offline PWA cache (IndexedDB &amp; Cache Storage):</strong> To work offline, sessionr
            caches API responses (such as tunes, repertoire, sets, and practice queues) and queues pending
            offline edits in <code>IndexedDB</code> (<code>sessionapp_offline_db</code>). Cached HTTP
            responses are cleared when you sign out. The service worker also caches static app files and
            audio soundfont samples locally.
          </li>
        </ul>

        <h2 style={{ marginTop: '1.75rem', fontSize: '1.15rem' }}>5. Infrastructure &amp; Third-Party Services</h2>
        <p>sessionr relies on the following service providers to deliver the application:</p>
        <ul style={{ paddingLeft: '1.25rem', margin: '0.5rem 0 1rem' }}>
          <li>
            <strong>Microsoft Entra External ID:</strong> Handles user sign-in and identity verification.
          </li>
          <li>
            <strong>Microsoft Azure:</strong> Hosts the web app (Azure Static Web Apps), APIs (Azure
            Functions), and database (Azure Cosmos DB for NoSQL).
          </li>
          <li>
            <strong>Cloudflare:</strong> Provides DNS, edge caching, and public sitemap / link-preview routing
            for <code>sessionr.org</code>.
          </li>
          <li>
            <strong>Soundfont Audio Files:</strong> Instrument audio samples used for MIDI/ABC playback and
            offline preloading are fetched from <code>paulrosen.github.io</code>.
          </li>
        </ul>

        <h2 style={{ marginTop: '1.75rem', fontSize: '1.15rem' }}>6. Data Retention, Export &amp; Your Rights</h2>
        <p>
          You can update your profile information, change your profile visibility, remove tunes or sets from
          your account, or export your repertoire as a CSV file directly from the Repertoire page at any time.
          Depending on where you live, you may also have rights to request access to, correction of, or
          deletion of your personal data.
        </p>
        <p>
          To request account deletion or ask about your data, email{' '}
          <a href="mailto:privacy@sessionr.org">privacy@sessionr.org</a>.
        </p>

        <h2 style={{ marginTop: '1.75rem', fontSize: '1.15rem' }}>7. Children&rsquo;s Privacy</h2>
        <p>
          sessionr is not directed at children under 13 (or the minimum age of digital consent in your
          jurisdiction), and we do not knowingly collect personal data from children.
        </p>

        <h2 style={{ marginTop: '1.75rem', fontSize: '1.15rem' }}>8. Changes &amp; Contact</h2>
        <p style={{ marginBottom: 0 }}>
          We may update this Privacy Policy as sessionr evolves, and we will update the effective date above
          when changes are posted. If you have questions about this policy or your privacy, contact us at{' '}
          <a href="mailto:privacy@sessionr.org">privacy@sessionr.org</a>.
        </p>
      </article>
    </section>
  )
}

export default PrivacyPolicy
