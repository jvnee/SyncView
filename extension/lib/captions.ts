// Restore the site's choice when switching players or leaving the room.
export class Captions {
  private previous = new Map<TextTrack, TextTrackMode>()
  private language = 'default'
  private video?: HTMLVideoElement
  private apply = () => {
    if (!this.video || this.language === 'default') return
    const tracks = Array.from(this.video.textTracks).filter(
      (t) => t.kind === 'subtitles' || t.kind === 'captions',
    )
    const chosen = tracks.find((t) => t.language.toLowerCase().split('-')[0] === this.language)
    if (!chosen && this.language !== 'off') return
    for (const track of tracks) {
      if (!this.previous.has(track)) this.previous.set(track, track.mode)
      track.mode = track === chosen ? 'showing' : 'disabled'
    }
  }
  select(video?: HTMLVideoElement, language = 'default') {
    if (video === this.video && language === this.language) return
    this.video?.textTracks.removeEventListener('addtrack', this.apply)
    for (const [track, mode] of this.previous) track.mode = mode
    this.previous.clear()
    this.language = language
    this.video = video
    if (video && language !== 'default') {
      video.textTracks.addEventListener('addtrack', this.apply)
      this.apply()
    }
  }
}
