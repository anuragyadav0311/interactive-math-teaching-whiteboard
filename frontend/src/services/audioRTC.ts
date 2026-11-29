export interface RemoteAudioStream {
  userId: string
  stream: MediaStream
}

type SignalSender = (
  type: 'RTC_OFFER' | 'RTC_ANSWER' | 'RTC_ICE_CANDIDATE',
  payload: Record<string, unknown>,
) => void

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
}

export class ClassroomAudioManager {
  private readonly sendSignal: SignalSender
  private readonly onRemoteStreamsChange: (streams: RemoteAudioStream[]) => void
  private localStream: MediaStream | null = null
  private readonly peers = new Map<string, RTCPeerConnection>()
  private readonly remoteStreams = new Map<string, MediaStream>()
  private readonly pendingCandidates = new Map<string, RTCIceCandidateInit[]>()
  private myUserId = ''

  constructor(
    sendSignal: SignalSender,
    onRemoteStreamsChange: (streams: RemoteAudioStream[]) => void,
  ) {
    this.sendSignal = sendSignal
    this.onRemoteStreamsChange = onRemoteStreamsChange
  }

  async enableMic(): Promise<void> {
    if (this.localStream) return
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia
    ) {
      throw new Error('Microphone access is not available in this browser context.')
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    })

    this.localStream = stream
    const audioTrack = stream.getAudioTracks()[0] ?? null
    if (!audioTrack) return

    for (const pc of this.peers.values()) {
      await this.attachLocalTrack(pc, audioTrack)
    }
  }

  disableMic(): void {
    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        track.stop()
      }
      this.localStream = null
    }
    for (const pc of this.peers.values()) {
      for (const sender of pc.getSenders()) {
        if (sender.track?.kind === 'audio' || sender.track === null) {
          void sender.replaceTrack(null)
        }
      }
    }
  }

  syncOnlinePeers(onlineUserIds: string[], myUserId: string): void {
    this.myUserId = myUserId
    const activeSet = new Set(onlineUserIds.filter((id) => id !== myUserId))

    for (const existingPeerId of Array.from(this.peers.keys())) {
      if (!activeSet.has(existingPeerId)) {
        this.closePeer(existingPeerId)
      }
    }

    for (const peerId of activeSet) {
      if (!this.peers.has(peerId) && myUserId < peerId) {
        void this.initiateOffer(peerId)
      }
    }
  }

  async handleSignal(
    senderId: string,
    type: 'RTC_OFFER' | 'RTC_ANSWER' | 'RTC_ICE_CANDIDATE',
    payload: {
      sdp?: RTCSessionDescriptionInit
      candidate?: RTCIceCandidateInit
    },
  ): Promise<void> {
    if (type === 'RTC_OFFER' && payload.sdp) {
      const pc = this.ensurePeer(senderId)
      await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp))
      await this.flushCandidates(senderId, pc)

      const localTrack = this.localStream?.getAudioTracks()[0] ?? null
      for (const transceiver of pc.getTransceivers()) {
        if (transceiver.receiver.track.kind === 'audio') {
          transceiver.direction = 'sendrecv'
          if (localTrack) {
            await transceiver.sender.replaceTrack(localTrack)
          }
        }
      }

      const answer = await pc.createAnswer()
      await pc.setLocalDescription(answer)
      this.sendSignal('RTC_ANSWER', {
        targetUserId: senderId,
        sdp: answer,
      })
      return
    }

    if (type === 'RTC_ANSWER' && payload.sdp) {
      const pc = this.peers.get(senderId)
      if (!pc) return
      await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp))
      await this.flushCandidates(senderId, pc)
      return
    }

    if (type === 'RTC_ICE_CANDIDATE' && payload.candidate) {
      const pc = this.peers.get(senderId)
      if (!pc || !pc.remoteDescription) {
        const queued = this.pendingCandidates.get(senderId) ?? []
        queued.push(payload.candidate)
        this.pendingCandidates.set(senderId, queued)
        return
      }
      try {
        await pc.addIceCandidate(new RTCIceCandidate(payload.candidate))
      } catch {
        // Ignore stale ICE candidates during renegotiation
      }
    }
  }

  dispose(): void {
    this.disableMic()
    for (const peerId of Array.from(this.peers.keys())) {
      this.closePeer(peerId)
    }
    this.pendingCandidates.clear()
    this.myUserId = ''
  }

  private async initiateOffer(peerId: string): Promise<void> {
    const pc = this.ensurePeer(peerId)
    const hasAudioTransceiver = pc
      .getTransceivers()
      .some((t) => t.receiver.track.kind === 'audio' || t.sender.track?.kind === 'audio')
    if (!hasAudioTransceiver) {
      const localTrack = this.localStream?.getAudioTracks()[0] ?? null
      pc.addTransceiver('audio', {
        direction: 'sendrecv',
        streams: this.localStream ? [this.localStream] : [],
      })
      if (localTrack) {
        await this.attachLocalTrack(pc, localTrack)
      }
    }

    const offer = await pc.createOffer()
    await pc.setLocalDescription(offer)
    if (this.peers.get(peerId) === pc && this.myUserId) {
      this.sendSignal('RTC_OFFER', {
        targetUserId: peerId,
        sdp: offer,
      })
    }
  }

  private ensurePeer(peerId: string): RTCPeerConnection {
    const existing = this.peers.get(peerId)
    if (existing) return existing

    const pc = new RTCPeerConnection(RTC_CONFIG)
    this.peers.set(peerId, pc)

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.sendSignal('RTC_ICE_CANDIDATE', {
          targetUserId: peerId,
          candidate: event.candidate.toJSON(),
        })
      }
    }

    pc.ontrack = (event) => {
      const stream = event.streams[0] ?? new MediaStream([event.track])
      this.remoteStreams.set(peerId, stream)
      this.emitRemoteStreams()
    }

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this.remoteStreams.delete(peerId)
        this.emitRemoteStreams()
      }
    }

    return pc
  }

  private async attachLocalTrack(
    pc: RTCPeerConnection,
    track: MediaStreamTrack,
  ): Promise<void> {
    const sender = pc
      .getSenders()
      .find((s) => s.track?.kind === 'audio' || s.track === null)
    if (sender) {
      await sender.replaceTrack(track)
    } else if (this.localStream) {
      pc.addTrack(track, this.localStream)
    }
  }

  private async flushCandidates(
    peerId: string,
    pc: RTCPeerConnection,
  ): Promise<void> {
    const queued = this.pendingCandidates.get(peerId)
    if (!queued || queued.length === 0) return
    this.pendingCandidates.delete(peerId)
    for (const candidate of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate))
      } catch {
        // Ignore stale candidates
      }
    }
  }

  private closePeer(peerId: string): void {
    const pc = this.peers.get(peerId)
    if (pc) {
      pc.close()
      this.peers.delete(peerId)
    }
    this.pendingCandidates.delete(peerId)
    if (this.remoteStreams.delete(peerId)) {
      this.emitRemoteStreams()
    }
  }

  private emitRemoteStreams(): void {
    const list = Array.from(this.remoteStreams.entries()).map(
      ([userId, stream]) => ({ userId, stream }),
    )
    this.onRemoteStreamsChange(list)
  }
}
