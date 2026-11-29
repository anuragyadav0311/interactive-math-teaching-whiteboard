import { useEffect, useRef } from 'react'
import type { RemoteAudioStream } from '../../services/audioRTC.ts'

interface RemoteAudioElementProps {
  stream: MediaStream
  muted: boolean
}

function RemoteAudioElement({ stream, muted }: RemoteAudioElementProps) {
  const audioRef = useRef<HTMLAudioElement>(null)

  useEffect(() => {
    const el = audioRef.current
    if (!el) return
    el.srcObject = stream
    void el.play().catch(() => {
      // Browser autoplay policies unblock as soon as user interacts
    })
  }, [stream])

  return <audio ref={audioRef} autoPlay playsInline muted={muted} />
}

interface AudioSinkProps {
  streams: RemoteAudioStream[]
  muted: boolean
}

export function AudioSink({ streams, muted }: AudioSinkProps) {
  if (streams.length === 0) return null
  return (
    <div className="audio-sink-hidden" aria-hidden="true">
      {streams.map((entry) => (
        <RemoteAudioElement
          key={entry.userId}
          stream={entry.stream}
          muted={muted}
        />
      ))}
    </div>
  )
}
