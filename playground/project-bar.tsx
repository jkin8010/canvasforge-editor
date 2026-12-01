import { useRef, useState } from 'react'
import { formatAssetCacheMegabytes, type LocalAssetEntry } from '../src/react/assets/local-asset-store.js'
import { formatAssetUpdatedAt, filterUnreferencedEntries, shortAssetKey } from '../src/react/assets/referenced-assets.js'
import { useI18n } from '../src/i18n/index.js'
import { projectErrorNoticeKey } from '../src/react/project/project-document.js'
import type { OpfsProjectEntry } from './opfs-project.js'

/** E4-CANVASFORGE-02：Playground 顶部工程工具栏（Save / Save As / Open + dirty/status）。 */
export interface PlaygroundProjectBarProps {
  readonly dirty: boolean
  readonly busy: boolean
  readonly status: 'idle' | 'saving' | 'opening' | 'saved' | 'opened'
  readonly error: { readonly code: string; readonly message: string } | null
  readonly notice: string | null
  readonly previewUrl: string | null
  readonly onSave: () => void
  readonly onSaveAs: () => void
  /** true ⇒ 允许打开文件选择器（dirty confirm/CODEC 检查由宿主完成）。 */
  readonly onRequestOpen: () => Promise<boolean>
  readonly onFileSelected: (file: File) => void
  readonly assetCache: { readonly count: number; readonly bytes: number }
  readonly cacheEntries: readonly LocalAssetEntry[]
  readonly referencedKeys: ReadonlySet<string>
  readonly currentProjectKeys: ReadonlySet<string>
  readonly sessionProtectedKeys: ReadonlySet<string>
  readonly onClearAssetCache: () => void
  readonly onDeleteCacheKeys: (keys: readonly string[]) => Promise<void>
  readonly onCleanUnreferenced: () => Promise<void>
  readonly onRefreshCache: () => void
  readonly opfsCache: {
    readonly supported: boolean | null
    readonly entries: readonly OpfsProjectEntry[]
    readonly totalBytes: number
    readonly busy: boolean
  }
  readonly onRefreshOpfs: () => void
  readonly onDeleteOpfsFile: (name: string) => void
  readonly onClearOpfs: () => void
}

export function PlaygroundProjectBar(props: PlaygroundProjectBarProps): React.ReactNode {
  const { t } = useI18n()
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [manageOpen, setManageOpen] = useState(false)
  const [cacheError, setCacheError] = useState<string | null>(null)
  const protectedKeys = new Set([...props.currentProjectKeys, ...props.sessionProtectedKeys, ...props.referencedKeys])
  const unreferenced = filterUnreferencedEntries(props.cacheEntries, protectedKeys)
  const statusKey = props.status === 'idle'
    ? (props.dirty ? 'dirty' : 'clean')
    : props.status
  return (
    <div className="canvasforge-playground-project-bar" data-canvasforge-region="project-bar">
      <button
        type="button"
        data-canvasforge-project-action="save"
        disabled={props.busy}
        onClick={props.onSave}
      >
        {props.busy ? t('editor.project.saving') : t('editor.project.save')}
      </button>
      <button
        type="button"
        data-canvasforge-project-action="save-as"
        disabled={props.busy}
        onClick={props.onSaveAs}
      >
        {t('editor.project.saveAs')}
      </button>
      <button
        type="button"
        data-canvasforge-project-action="open"
        disabled={props.busy}
        onClick={() => {
          void props.onRequestOpen().then((allowed) => {
            if (allowed) inputRef.current?.click()
          })
        }}
      >
        {props.busy ? t('editor.project.opening') : t('editor.project.open')}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept=".canvasforge,application/x-canvasforge,application/zip"
        data-canvasforge-project-file
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) props.onFileSelected(file)
        }}
      />
      <span
        className="canvasforge-playground-project-status"
        data-canvasforge-project-status={props.status}
        data-canvasforge-project-dirty={props.dirty ? 'true' : 'false'}
        role="status"
      >
        {t(`editor.project.status.${statusKey}`)}
      </span>
      {props.notice && <span className="canvasforge-playground-project-notice" data-canvasforge-project-notice>{props.notice}</span>}
      {props.error && (
        <span
          className="canvasforge-playground-project-error"
          role="alert"
          data-canvasforge-project-error={props.error.code}
          title={props.error.message}
        >
          {t(projectErrorNoticeKey(props.error.code))}
        </span>
      )}
      {props.previewUrl && (
        <img className="canvasforge-playground-project-preview" data-canvasforge-project-preview src={props.previewUrl} alt="" />
      )}
      <span
        className="canvasforge-playground-asset-cache"
        data-canvasforge-asset-cache
        data-canvasforge-asset-cache-count={props.assetCache.count}
        data-canvasforge-asset-cache-bytes={props.assetCache.bytes}
      >
        {t('editor.project.assetCache', { count: props.assetCache.count, size: formatAssetCacheMegabytes(props.assetCache.bytes) })}
      </span>
      <button
        type="button"
        data-canvasforge-asset-cache-clear
        disabled={props.busy || props.assetCache.count === 0}
        onClick={() => {
          if (!window.confirm(t('editor.project.assetCacheClearConfirm'))) return
          props.onClearAssetCache()
        }}
      >
        {t('editor.project.assetCacheClear')}
      </button>
      <button type="button" data-canvasforge-asset-cache-manage disabled={props.busy} onClick={() => { setManageOpen(true); setCacheError(null); props.onRefreshCache() }}>
        {t('editor.project.cacheManage.manage')}
      </button>
      {manageOpen && (
        <div className="canvasforge-asset-cache-backdrop" role="dialog" aria-modal="true" data-canvasforge-asset-cache-dialog>
          <div className="canvasforge-asset-cache-dialog">
            <h3>{t('editor.project.cacheManage.title')}</h3>
            <p className="canvasforge-asset-cache-hint">{t('editor.project.cacheManage.hint')}</p>
            <section className="canvasforge-opfs-cache" data-canvasforge-opfs-cache data-canvasforge-opfs-supported={props.opfsCache.supported === null ? 'loading' : props.opfsCache.supported ? 'true' : 'false'}>
              <div className="canvasforge-opfs-cache-heading">
                <h4>{t('editor.project.opfsCache.title')}</h4>
                <button type="button" data-canvasforge-opfs-refresh disabled={props.opfsCache.busy} onClick={props.onRefreshOpfs}>{t('editor.project.opfsCache.refresh')}</button>
              </div>
              {props.opfsCache.supported === false ? (
                <p className="canvasforge-placeholder-text" data-canvasforge-opfs-unsupported>{t('editor.project.opfsCache.unsupported')}</p>
              ) : (
                <>
                  <p className="canvasforge-asset-cache-hint" data-canvasforge-opfs-summary data-canvasforge-opfs-count={props.opfsCache.entries.length} data-canvasforge-opfs-bytes={props.opfsCache.totalBytes}>
                    {t('editor.project.opfsCache.summary', { count: props.opfsCache.entries.length, size: formatAssetCacheMegabytes(props.opfsCache.totalBytes) })}
                  </p>
                  {props.opfsCache.entries.length === 0 ? (
                    <p className="canvasforge-placeholder-text" data-canvasforge-opfs-empty>{t('editor.project.opfsCache.empty')}</p>
                  ) : (
                    <table className="canvasforge-asset-cache-table">
                      <thead><tr>
                        <th>{t('editor.project.opfsCache.name')}</th>
                        <th>{t('editor.project.opfsCache.size')}</th>
                        <th>{t('editor.project.opfsCache.updated')}</th>
                        <th />
                      </tr></thead>
                      <tbody>
                        {props.opfsCache.entries.map((entry) => (
                          <tr key={entry.name} data-canvasforge-opfs-file={entry.name}>
                            <td title={entry.name}><code>{entry.name}</code></td>
                            <td>{formatAssetCacheMegabytes(entry.byteSize)}</td>
                            <td>{new Date(entry.lastModified).toISOString()}</td>
                            <td><button type="button" data-canvasforge-opfs-delete={entry.name} onClick={() => props.onDeleteOpfsFile(entry.name)}>{t('editor.project.opfsCache.delete')}</button></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                  <button type="button" data-canvasforge-opfs-clear disabled={props.opfsCache.entries.length === 0} onClick={() => {
                    if (!window.confirm(t('editor.project.opfsCache.clearConfirm', { count: props.opfsCache.entries.length }))) return
                    props.onClearOpfs()
                  }}>{t('editor.project.opfsCache.clear')}</button>
                </>
              )}
            </section>
            {cacheError && <p className="canvasforge-playground-project-error" role="alert">{cacheError}</p>}
            {props.cacheEntries.length === 0 ? (
              <p className="canvasforge-placeholder-text" data-canvasforge-asset-cache-empty>{t('editor.project.cacheManage.empty')}</p>
            ) : (
              <table className="canvasforge-asset-cache-table">
                <thead><tr>
                  <th>{t('editor.project.cacheManage.key')}</th>
                  <th>{t('editor.project.cacheManage.size')}</th>
                  <th>{t('editor.project.cacheManage.mime')}</th>
                  <th>{t('editor.project.cacheManage.updated')}</th>
                  <th>{t('editor.project.cacheManage.state')}</th>
                  <th />
                </tr></thead>
                <tbody>
                  {props.cacheEntries.map((entry) => {
                    const referenced = protectedKeys.has(entry.key)
                    const currentProject = props.currentProjectKeys.has(entry.key)
                    const historyProtected = !currentProject && props.sessionProtectedKeys.has(entry.key)
                    return (
                      <tr key={entry.key} data-canvasforge-asset-cache-row={entry.key} data-canvasforge-asset-cache-referenced={referenced ? 'true' : 'false'}>
                        <td title={entry.key}><code>{shortAssetKey(entry.key)}</code></td>
                        <td>{formatAssetCacheMegabytes(entry.byteSize)}</td>
                        <td>{entry.mimeType}</td>
                        <td>{formatAssetUpdatedAt(entry.updatedAt)}</td>
                        <td>{currentProject ? t('editor.project.cacheManage.referenced') : historyProtected ? t('editor.project.cacheManage.sessionProtected') : t('editor.project.cacheManage.unreferenced')}</td>
                        <td>
                          <button type="button" data-canvasforge-asset-cache-delete={entry.key} disabled={referenced || props.busy}
                            title={referenced ? t('editor.project.cacheManage.referencedHint') : undefined}
                            onClick={() => {
                              setCacheError(null)
                              void props.onDeleteCacheKeys([entry.key]).catch((error: unknown) => setCacheError(error instanceof Error ? error.message : 'DELETE_FAILED'))
                            }}>
                            {t('editor.project.cacheManage.delete')}
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
            <div className="canvasforge-asset-cache-actions">
              <button type="button" data-canvasforge-asset-cache-refresh onClick={() => { setCacheError(null); props.onRefreshCache() }}>{t('editor.project.cacheManage.refresh')}</button>
              <button type="button" data-canvasforge-asset-cache-clean disabled={props.busy || unreferenced.length === 0} onClick={() => {
                if (!window.confirm(t('editor.project.cacheManage.cleanConfirm'))) return
                setCacheError(null)
                void props.onCleanUnreferenced().catch((error: unknown) => setCacheError(error instanceof Error ? error.message : 'CLEAN_FAILED'))
              }}>{t('editor.project.cacheManage.clean')}</button>
              <button type="button" data-canvasforge-asset-cache-dialog-close onClick={() => setManageOpen(false)}>{t('editor.project.cacheManage.close')}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
