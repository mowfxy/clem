// Hands the microphone's sound to the page in steps of 80 ms (1280 samples at 16 kHz); see Transcribe.tsx.
registerProcessor("mic-steps", class extends AudioWorkletProcessor {
  constructor() { super(); this.step = new Float32Array(1280); this.at = 0; }
  process([[sound]]) {
    if (sound) for (let i = 0; i < sound.length; i++) {
      this.step[this.at++] = sound[i];
      if (this.at === this.step.length) { this.port.postMessage(this.step, [this.step.buffer]); this.step = new Float32Array(1280); this.at = 0; }
    }
    return true;
  }
});
