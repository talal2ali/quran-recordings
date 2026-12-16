// Sends the microphone's samples to the page as 16-bit blocks of 2048.
registerProcessor("pcm", class extends AudioWorkletProcessor {
  constructor() { super(); this.b = new Int16Array(2048); this.n = 0; }
  process(i) {
    const x = i[0][0];
    if (x) for (const v of x) {
      this.b[this.n++] = Math.max(-32768, Math.min(32767, Math.round(v * 32767)));
      if (this.n === 2048) { this.port.postMessage(this.b.slice()); this.n = 0; }
    }
    return true;
  }
});
