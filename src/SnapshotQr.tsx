import { useMemo, useState } from 'react'
import { ArrowDownToLine } from 'lucide-react'
import { downloadBlob } from './files'
import { localDate } from './model'
import { usePreferences } from './preferences'
import { isLocalLink, linkQrCode, qrCodePng, type QrCode } from './qrCode'
import { CloseButton, Modal } from './ui'

/** Shows a share link as a QR code. It is drawn in the browser, so it also works offline. */
export function SnapshotQr({ link, close }: { link: string; close: () => void }) {
  const { t } = usePreferences()
  const code = useMemo(() => linkQrCode(link), [link])
  const [failed, setFailed] = useState(false)

  async function download(image: QrCode) {
    try {
      downloadBlob(await qrCodePng(image), `stackatlas-qr-${localDate()}.png`)
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }

  return (
    <Modal close={close} labelledBy="qr-heading">
      <header><h2 id="qr-heading">{t('Workspace QR code')}</h2><CloseButton onClick={close} /></header>
      {!code ? <p className="notice" role="alert">{t('This workspace is too large for a QR code. Copy the shareable link or export JSON instead.')}</p> : <>
        <p>{t('Scan to open a copy of this workspace on another device. Anyone with the code can read it.')}</p>
        <svg className="qr-code" viewBox={`0 0 ${code.size} ${code.size}`} shapeRendering="crispEdges" role="img" aria-label={t('Workspace QR code')}>
          <rect width={code.size} height={code.size} fill="#fff" /><path d={code.path} fill="#000" />
        </svg>
        {isLocalLink(link) && <p className="notice">{t('StackAtlas is running on this computer only, so other devices cannot open this link.')}</p>}
        {code.dense && <p className="notice">{t('This workspace makes a very dense code that some cameras cannot read. If scanning fails, copy the shareable link instead.')}</p>}
        {failed && <p className="notice" role="alert">{t('The QR code could not be downloaded.')}</p>}
        <div className="confirm-actions"><button type="button" className="button primary" onClick={() => void download(code)}><ArrowDownToLine size={15} aria-hidden />{t('Download PNG')}</button></div>
      </>}
    </Modal>
  )
}
