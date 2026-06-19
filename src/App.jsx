import { useState, useRef, useCallback } from 'react'
import { Analytics } from '@vercel/analytics/react'
import './index.css'

async function analyzeImage(base64, mediaType) {
  // Same-origin endpoint. In production this is the Vercel function at
  // api/analyze.js; in dev it's mirrored by a Vite middleware. Either way
  // the API key stays server-side and never reaches the browser.
  const res = await fetch('/api/analyze', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 1024,
      system:
        'Do not recommend prescription-strength treatments, retinoids, or any ingredient contraindicated for sensitive or young skin. Always recommend consulting a dermatologist before starting any new skincare regimen. Keep recommendations conservative and suitable for general adult audiences.',
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'image',
              source: { type: 'base64', media_type: mediaType, data: base64 },
            },
            {
              type: 'text',
              text: `You are a skincare specialist. Analyze the skin visible in this face photo.
Identify 3-5 visible skin concerns and provide specific ingredient-based
recommendations for each. Return JSON only, no other text:

{
  "concerns": [
    {
      "label": "<concern in caps, 1–3 words max, e.g. DEHYDRATION, UNEVEN TONE>",
      "observation": "<one sentence: what you see>",
      "recommendation": "<one sentence: specific ingredient or product type and how to use it>"
    }
  ]
}

Keep labels to 1–3 words. Tone: clinical, specific, unhurried. No filler. No brand names.`,
            },
          ],
        },
      ],
    }),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err?.error?.message || `API error ${res.status}`)
  }
  const data = await res.json()
  const text = data.content[0].text
  // Extract the JSON object even if wrapped in code fences or trailing prose.
  const match = text.match(/\{[\s\S]*\}/)
  if (!match) throw new Error('Could not read the analysis. Please try again.')
  return JSON.parse(match[0])
}

// Downscale + re-encode to JPEG before upload. Keeps the payload small
// (phone photos are multi-MB, which both exceeds Anthropic's image-size
// limit and breaks proxy header injection), and normalizes any input
// format. 1568px is Anthropic's max long edge — larger is resized anyway.
function processImage(file, maxDim = 1568, quality = 0.85) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      let { width, height } = img
      const longEdge = Math.max(width, height)
      if (longEdge > maxDim) {
        const scale = maxDim / longEdge
        width = Math.round(width * scale)
        height = Math.round(height * scale)
      }
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      canvas.getContext('2d').drawImage(img, 0, 0, width, height)
      canvas.toBlob(
        (blob) => {
          if (!blob) return reject(new Error('Could not process image.'))
          const reader = new FileReader()
          reader.onload = () =>
            resolve({ base64: reader.result.split(',')[1], mediaType: 'image/jpeg' })
          reader.onerror = () => reject(new Error('Could not read image.'))
          reader.readAsDataURL(blob)
        },
        'image/jpeg',
        quality
      )
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Could not load that image. Try a JPEG or PNG.'))
    }
    img.src = url
  })
}

/* ── Header ── */
function Header() {
  return (
    <header className="hdr">
      <div className="hdr-diamond" />
      <span className="hdr-logo">Miroir</span>
      <span className="hdr-sub">Skin Analysis</span>
    </header>
  )
}

/* ── Upload screen ── */
function UploadScreen({ onFile, onCamera }) {
  const inputRef = useRef(null)

  function handleChange(e) {
    const file = e.target.files?.[0]
    if (file) onFile(file)
  }

  return (
    <>
      <div className="upload-hero">
        <h1>Your skin,<br />analyzed.</h1>
        <p>A considered reading of what your skin<br />needs now.</p>
      </div>

      <div className="upload-card">
        <div className="upload-icon-circle">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#C9A84C" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <line x1="12" y1="19" x2="12" y2="5" />
            <polyline points="5 12 12 5 19 12" />
          </svg>
        </div>

        <span className="upload-label">Add your photo</span>
        <span className="upload-hints">WELL-LIT · NO MAKEUP · FACE FORWARD</span>

        <button className="btn-dark" onClick={() => inputRef.current?.click()}>
          Choose Photo
        </button>
        <button className="btn-outline" onClick={onCamera}>
          Use Camera
        </button>

        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={handleChange}
        />
      </div>

      <p className="privacy">Analyzed privately on request. Your photo is never stored.</p>
    </>
  )
}

/* ── Camera ── */
function CameraModal({ onCapture, onClose }) {
  const videoRef = useRef(null)
  const streamRef = useRef(null)
  const [error, setError] = useState(null)
  const [ready, setReady] = useState(false)

  const startCamera = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 1280 } },
      })
      streamRef.current = stream
      if (videoRef.current) {
        videoRef.current.srcObject = stream
        videoRef.current.onloadedmetadata = () => setReady(true)
      }
    } catch (e) {
      setError('Camera access denied. Please allow camera access and try again.')
    }
  }, [])

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach(t => t.stop())
  }, [])

  function handleRef(el) {
    videoRef.current = el
    if (el && !streamRef.current) startCamera()
  }

  function capture() {
    const video = videoRef.current
    if (!video) return
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    canvas.getContext('2d').drawImage(video, 0, 0)
    canvas.toBlob(blob => {
      stopCamera()
      onCapture(new File([blob], 'capture.jpg', { type: 'image/jpeg' }))
    }, 'image/jpeg', 0.92)
  }

  function close() {
    stopCamera()
    onClose()
  }

  return (
    <div className="cam-overlay">
      <div className="cam-modal">
        <h3>Position your face</h3>
        {error ? (
          <p className="error-text">{error}</p>
        ) : (
          <video ref={handleRef} className="cam-video" autoPlay playsInline muted />
        )}
        <div className="cam-btns">
          {!error && (
            <button className="btn-dark" onClick={capture} disabled={!ready}>
              Capture
            </button>
          )}
          <button className="btn-outline" onClick={close}>Cancel</button>
        </div>
      </div>
    </div>
  )
}

/* ── Loading ── */
function Loading() {
  return (
    <div className="loading-wrap">
      <span className="loading-text">Reading your skin...</span>
    </div>
  )
}

/* ── Results ── */
function Results({ imageUrl, concerns, onReset }) {
  return (
    <>
      <img src={imageUrl} alt="Your photo" className="results-thumb" />
      <h1 className="results-headline">Your analysis.</h1>

      <div className="gold-rule">
        <div className="rule-diamond" />
      </div>

      <div className="concerns">
        {concerns.map((c, i) => (
          <div className="concern-card" key={i}>
            <div className="c-label">{c.label}</div>
            <p className="c-obs">{c.observation}</p>
            <div className="c-rec">
              <div className="rec-diamond" />
              <p>{c.recommendation}</p>
            </div>
          </div>
        ))}
      </div>

      <p className="results-disclaimer">
        These recommendations are for informational purposes only and are not a
        substitute for professional dermatological advice.
      </p>

      <div className="reset-wrap">
        <button className="btn-outline" onClick={onReset}>
          Analyze Another Photo
        </button>
      </div>
    </>
  )
}

/* ── App ── */
export default function App() {
  const [screen, setScreen] = useState('upload') // upload | loading | results
  const [showCamera, setShowCamera] = useState(false)
  const [imageUrl, setImageUrl] = useState(null)
  const [concerns, setConcerns] = useState([])
  const [error, setError] = useState(null)

  async function handleFile(file) {
    setError(null)
    const url = URL.createObjectURL(file)
    setImageUrl(url)
    setScreen('loading')
    try {
      const { base64, mediaType } = await processImage(file)
      const result = await analyzeImage(base64, mediaType)
      if (!result.concerns?.length) {
        throw new Error('No skin could be analyzed. Try a well-lit, face-forward photo with no makeup.')
      }
      setConcerns(result.concerns)
      setScreen('results')
    } catch (e) {
      setError(e.message)
      setScreen('upload')
    }
  }

  function reset() {
    if (imageUrl) URL.revokeObjectURL(imageUrl)
    setImageUrl(null)
    setConcerns([])
    setError(null)
    setScreen('upload')
  }

  return (
    <div className="shell">
      <Header />

      {screen === 'upload' && (
        <>
          <UploadScreen onFile={handleFile} onCamera={() => setShowCamera(true)} />
          {error && <p className="error-text" style={{ marginTop: 16, padding: '0 20px' }}>{error}</p>}
        </>
      )}

      {screen === 'loading' && <Loading />}

      {screen === 'results' && (
        <Results imageUrl={imageUrl} concerns={concerns} onReset={reset} />
      )}

      {showCamera && (
        <CameraModal
          onCapture={file => { setShowCamera(false); handleFile(file) }}
          onClose={() => setShowCamera(false)}
        />
      )}
      <Analytics />
    </div>
  )
}
