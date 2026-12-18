export type GuidanceStep = 1 | 2;

/**
 * Waits for both generation and audible playback to finish before offering help.
 * No timers live here: the browser supplies time, playback, and availability.
 */
export class ConversationPacer {
  private childSpeaking = false;
  private awaitingReply = true;
  private responseActive = false;
  private speechVersion = 0;
  private responseSpeechVersion = 0;
  private quietSince: number | null = null;
  private hints = 0;

  reset() {
    this.childSpeaking = false;
    this.awaitingReply = true;
    this.responseActive = false;
    this.speechVersion = 0;
    this.responseSpeechVersion = 0;
    this.quietSince = null;
    this.hints = 0;
  }

  pause() {
    this.quietSince = null;
  }

  childStarted() {
    this.childSpeaking = true;
    this.awaitingReply = true;
    this.speechVersion += 1;
    this.quietSince = null;
    this.hints = 0;
  }

  childStopped() {
    this.childSpeaking = false;
    this.awaitingReply = true;
    this.quietSince = null;
  }

  responseStarted() {
    this.responseActive = true;
    this.responseSpeechVersion = this.speechVersion;
    this.quietSince = null;
  }

  responseFinished(completed: boolean) {
    this.responseActive = false;
    // A cancelled old reply must not erase a child's newer, unfinished turn.
    if (completed && !this.childSpeaking && this.speechVersion === this.responseSpeechVersion) {
      this.awaitingReply = false;
    }
  }

  tick(now: number, available: boolean, playing: boolean): GuidanceStep | null {
    if (!available || playing || this.childSpeaking || this.awaitingReply || this.responseActive) {
      this.pause();
      return null;
    }
    if (this.hints >= 2) return null;
    if (this.quietSince === null) {
      this.quietSince = now;
      return null;
    }
    const delay = this.hints === 0 ? 12_000 : 20_000;
    if (now - this.quietSince < delay) return null;

    this.hints += 1;
    this.quietSince = null;
    // Reserve the turn immediately, before the gateway acknowledges the request.
    this.awaitingReply = true;
    return this.hints as GuidanceStep;
  }
}
