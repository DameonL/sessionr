"use client";

import { useState, useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import Link from '@/utils/routerCompat'
import { useRouter, useSearchParams, usePathname, useParams } from '@/utils/routerCompat'
import { getGroupDetails, getGroupSessions, joinGroup, leaveGroup, parseServerDate } from '../../../services/api'
import { currentUserId, currentUserProfile, useAuthStatus, useSignal } from '../../../state/appState'
import { GroupDetailProvider } from '../../../views/group/groupDetailContext'
import { usePageMeta } from '../../../hooks/usePageMeta'
import { groupJsonLd } from '../../../seo/structuredData'
import { GroupLocationLabel } from '../../../components/GroupLocationLabel'
import { QRCodeModal } from '../../../components/QRCodeModal'
import { Spinner } from '../../../components/Spinner'
import { TabNav, type Tab } from '../../../components/TabNav'
import {
  IconArrowLeft,
  IconBookOpen,
  IconCalendar,
  IconClock,
  IconListMusic,
  IconLock,
  IconMusic,
  IconQrCode,
  IconSettings,
  IconShield,
  IconUsers,
  IconZap,
} from '../../../components/Icons'

export default function GroupDetailLayout({ children }: { children: React.ReactNode }) {
  const { groupId } = useParams<{ groupId: string }>()
  const userId = useSignal(currentUserId)
  const profile = useSignal(currentUserProfile)
  const authStatus = useAuthStatus()
  const queryClient = useQueryClient()
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()

  const [shareUrl, setShareUrl] = useState('')
  const [inviteCodeInput, setInviteCodeInput] = useState(searchParams.get('code') ?? '')
  const [showQrModal, setShowQrModal] = useState(false)

  useEffect(() => {
    if (typeof window !== 'undefined') {
      setShareUrl(window.location.origin + `/group/${groupId}`)
    }
  }, [groupId])

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['group-details', groupId, userId] })
    queryClient.invalidateQueries({ queryKey: ['groups', userId] })
    queryClient.invalidateQueries({ queryKey: ['group-sessions', groupId, userId] })
  }

  const groupQuery = useQuery({
    queryKey: ['group-details', groupId, userId],
    queryFn: () => getGroupDetails(groupId, userId),
    enabled: !!groupId,
  })

  const detailsForMeta = groupQuery.data
  // Same key as GroupOverviewPanel, so this shares its cache entry rather than refetching.
  // Feeds the Event structured data for upcoming sessions of public groups.
  const sessionsQuery = useQuery({
    queryKey: ['group-sessions', groupId, userId],
    queryFn: () => getGroupSessions(groupId, userId),
    enabled: !!groupId && !!detailsForMeta && !detailsForMeta.isPrivate,
  })
  const isPrivateMeta = detailsForMeta?.isPrivate ?? false
  usePageMeta(
    groupQuery.isError
      ? {
          title: 'Group not found',
          description: 'The requested session group could not be found.',
          robots: 'noindex, nofollow',
        }
      : detailsForMeta
        ? isPrivateMeta
          ? {
              title: detailsForMeta.name,
              description: 'Private traditional music session group on sessionr.',
              robots: 'noindex, nofollow',
            }
          : {
              title: detailsForMeta.city
                ? `${detailsForMeta.name} (${[detailsForMeta.city, detailsForMeta.region].filter(Boolean).join(', ')})`
                : detailsForMeta.name,
              description:
                detailsForMeta.description?.slice(0, 155) ||
                `View session calendar, master tune list, and set lists for ${detailsForMeta.name}.`,
              canonicalPath: `/group/${detailsForMeta.groupId}`,
              jsonLd: groupJsonLd(
                detailsForMeta,
                (sessionsQuery.data ?? []).map((session) => ({
                  ...session,
                  startsAt: parseServerDate(session.startsAt),
                })),
              ),
            }
        : {
            title: 'Session Group',
            canonicalPath: groupId ? `/group/${groupId}` : '/groups',
          }
  )

  const joinMutation = useMutation({
    mutationFn: () => joinGroup(groupId, inviteCodeInput.trim() || undefined),
    onSuccess: invalidate,
  })

  const leaveMutation = useMutation({
    mutationFn: () => leaveGroup(groupId),
    onSuccess: () => {
      invalidate()
      router.push('/groups')
    },
  })

  if (groupQuery.isPending) {
    return <section><div className="spinner-row"><Spinner /></div></section>
  }

  if (groupQuery.isError || !groupQuery.data) {
    return (
      <section>
        <p className="error">Could not load group details.</p>
        <Link href="/groups" prefetch={false}>← Back to groups</Link>
      </section>
    )
  }

  const isModerator = !!profile?.isModerator
  const details = groupQuery.data
  const showSignedInUi = authStatus !== 'anonymous'
  const isMember = details.viewerStatus === 'Active'
  const isPending = details.viewerStatus === 'Pending'
  const viewer = details.members.find((m) => m.userId === userId)
  const isAdmin = viewer?.role === 'Administrator' || viewer?.role === 'Owner' || isModerator
  const isOwner = viewer?.role === 'Owner'

  // Private groups hide all content from non-approved viewers; show a join gate instead unless caller is a Moderator.
  if (details.isPrivate && !isMember && !isModerator) {
    return (
      <section>
        <div style={{ marginBottom: '1rem' }}>
          <Link href="/groups" prefetch={false} className="quiet-link" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.88rem', color: 'var(--muted)' }}>
            <IconArrowLeft size={15} /> Back to groups
          </Link>
        </div>
        <h1 style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
          <IconLock size={22} style={{ color: 'var(--muted)' }} /> {details.name}
        </h1>
        <div className="card" style={{ padding: '1.5rem', marginTop: '1rem' }}>
          <p>This is a private group. {isPending ? '' : 'You need an invite code or admin approval to join.'}</p>

          {!showSignedInUi ? (
            <>
              <p className="tune-meta">Sign in to request access or enter an invite code.</p>
              <Link href="/login" prefetch={false}><button>Sign In</button></Link>
            </>
          ) : isPending ? (
            <>
              <p className="tune-meta">Your request to join is pending approval from a group admin.</p>
              <button
                className="secondary danger-hover"
                onClick={() => leaveMutation.mutate()}
                disabled={leaveMutation.isPending}
              >
                Withdraw Request
              </button>
            </>
          ) : (
            <>
              <label>
                Invite code (optional — leave blank to request approval instead)
                <input
                  type="text"
                  value={inviteCodeInput}
                  onChange={(e) => setInviteCodeInput(e.target.value)}
                  placeholder="e.g. AB3DE9FG"
                  style={{ display: 'block', marginTop: '0.35rem', fontFamily: 'monospace' }}
                />
              </label>
              <button
                style={{ marginTop: '1rem' }}
                onClick={() => joinMutation.mutate()}
                disabled={joinMutation.isPending}
              >
                {inviteCodeInput.trim() ? 'Join with Code' : 'Request to Join'}
              </button>
              {joinMutation.isSuccess && joinMutation.data.status === 'Pending' && (
                <p className="tune-meta" style={{ marginTop: '0.75rem' }}>Request sent — waiting for approval.</p>
              )}
              {joinMutation.isError && (
                <p className="error" style={{ marginTop: '0.75rem' }}>
                  {(joinMutation.error as Error).message || 'Could not join this group.'}
                </p>
              )}
            </>
          )}
        </div>
      </section>
    )
  }

  const base = `/group/${groupId}`
  const tabs: Tab[] = [
    { href: base, label: 'Overview & Calendar', icon: <IconCalendar size={15} /> },
    { href: `${base}/tunes`, label: 'Master Tune List', icon: <IconMusic size={15} />, badge: details.masterTunes.length },
    { href: `${base}/sets`, label: 'Set Lists', icon: <IconListMusic size={15} /> },
    { href: `${base}/repertoire`, label: 'Shared Repertoire', icon: <IconBookOpen size={15} /> },
    { href: `${base}/activity`, label: 'Activity', icon: <IconZap size={15} /> },
    { href: `${base}/members`, label: 'Members', icon: <IconUsers size={15} />, badge: details.members.length },
    ...(isAdmin ? [{ href: `${base}/settings`, label: 'Settings', icon: <IconSettings size={15} /> }] : []),
  ]

  return (
    <section>
      <div style={{ marginBottom: '1rem' }}>
        <Link href="/groups" prefetch={false} className="quiet-link" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.88rem', color: 'var(--muted)' }}>
          <IconArrowLeft size={15} /> Back to groups
        </Link>
      </div>

      {isModerator && details.isPrivate && !isMember && (
        <div
          className="card"
          style={{
            padding: '0.75rem 1.25rem',
            marginBottom: '1rem',
            background: 'var(--danger-soft)',
            border: '1px solid var(--danger)',
            borderRadius: '8px',
            color: 'var(--danger)',
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
          }}
        >
          <IconShield size={16} />
          <span>Moderator Inspection Mode — Viewing Private Group</span>
        </div>
      )}

      <div className="page-header">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
            <h1 style={{ margin: 0 }}>
              {details.isPrivate && <IconLock size={20} style={{ color: 'var(--muted)' }} />}
              {details.name}
            </h1>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.95rem', fontWeight: 600 }}>
              <GroupLocationLabel location={details} iconSize={15} />
            </span>
          </div>
          <div style={{ display: 'flex', gap: '1.15rem', marginTop: '0.4rem', fontSize: '0.85rem', color: 'var(--muted)', flexWrap: 'wrap' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
              <IconUsers size={14} /> {details.members.length} {details.members.length === 1 ? 'member' : 'members'}
            </span>
            {details.schedules && details.schedules.length > 0 && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                <IconClock size={14} /> {details.schedules.map((s) => (s.name ? `${s.name} (${s.meetingScheduleText || 'Regular meetup'})` : (s.meetingScheduleText || 'Regular meetup'))).join(' • ')}
              </span>
            )}
          </div>
        </div>

        {isMember ? (
          isOwner ? (
            <span className="tune-meta" style={{ fontSize: '0.8rem', maxWidth: '18rem', textAlign: 'right' }}>
              As the owner you can&rsquo;t leave — transfer ownership (Members) or delete the group (Settings).
            </span>
          ) : (
            <button
              className="secondary danger-hover"
              onClick={() => leaveMutation.mutate()}
              disabled={leaveMutation.isPending}
            >
              Leave Group
            </button>
          )
        ) : showSignedInUi ? (
          <button
            onClick={() => joinMutation.mutate()}
            disabled={joinMutation.isPending}
          >
            Join Group
          </button>
        ) : (
          <Link href="/login" prefetch={false}><button>Sign In to Join</button></Link>
        )}
      </div>

      {details.description && (
        <div className="card" style={{ padding: '1rem', marginBottom: '1.25rem', background: 'var(--surface-2)' }}>
          <p style={{ margin: 0, lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>
            {details.description}
          </p>
        </div>
      )}

      {leaveMutation.isError && (
        <p className="error" style={{ marginBottom: '1rem' }}>
          {(leaveMutation.error as Error).message || 'Could not leave group.'}
        </p>
      )}

      {!isMember && (
        <div className="card" style={{ background: 'var(--rust-soft)', border: '1px solid var(--accent)', padding: '1rem', marginBottom: '1.5rem' }}>
          <p style={{ margin: 0, color: 'var(--accent)' }}>
            <strong>Guest View:</strong> You are viewing this group dashboard{showSignedInUi ? '' : ' as a visitor'}.{' '}
            {showSignedInUi ? 'Join the group to share your repertoire and play history.' : (
              <>
                <Link href="/login" prefetch={false}>Sign in</Link> to join, RSVP, and share your repertoire.
              </>
            )}
          </p>
        </div>
      )}

      <TabNav tabs={tabs} activeHref={pathname} fallbackHref={base} label="Group Details" />

      <GroupDetailProvider
        value={{ groupId, userId, details, viewer, isAdmin, isMember, isOwner, isModerator, showSignedInUi, invalidate }}
      >
        {children}
      </GroupDetailProvider>

      {/* Sharing Invite Box */}
      <div className="card" style={{ marginTop: '2.5rem', border: '1px dashed var(--border)', background: 'var(--surface)' }}>
        <h3>Invite Musicians</h3>
        <p className="tune-meta">
          {details.isPrivate
            ? 'Share this link or QR code — since the group is private, members scanning the QR code will automatically have the invite code pre-filled.'
            : 'Share this link or QR code with other session players so they can view and join your group:'}
        </p>
        <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.5rem', flexWrap: 'wrap' }}>
          <input
            type="text"
            readOnly
            value={details.isPrivate && details.inviteCode ? `${shareUrl}?code=${details.inviteCode}` : shareUrl}
            style={{ flex: 1, minWidth: '220px', padding: '0.5rem', fontFamily: 'monospace', fontSize: '0.9rem' }}
          />
          <button
            onClick={() => {
              const link = details.isPrivate && details.inviteCode ? `${shareUrl}?code=${details.inviteCode}` : shareUrl
              navigator.clipboard.writeText(link)
              alert('Join link copied to clipboard!')
            }}
          >
            Copy Link
          </button>
          <button
            className="secondary"
            onClick={() => setShowQrModal(true)}
          >
            <IconQrCode size={15} /> Show QR Code
          </button>
        </div>
      </div>

      <QRCodeModal
        isOpen={showQrModal}
        onClose={() => setShowQrModal(false)}
        title={`Group Invite: ${details.name}`}
        subtitle={details.isPrivate ? 'Scan with a phone camera to join this private group' : 'Scan to open and join this group'}
        url={details.isPrivate && details.inviteCode ? `${shareUrl}?code=${details.inviteCode}` : shareUrl}
        downloadFilename={`group-${details.name.toLowerCase().replace(/[^a-z0-9]/g, '-')}-qr.png`}
      />
    </section>
  )
}
