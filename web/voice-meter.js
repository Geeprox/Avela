// Only the remote track of the short Live sample is connected here.
// Send mono chunks ~20 times a second, independent of the display refresh rate.
class VoiceMeter extends AudioWorkletProcessor {
  constructor() {
    super()
    this.chunk=new Float32Array(2048)
    this.offset=0
  }
  process([input]) {
    const samples=input[0]
    if (!samples) return true
    for (let i=0;i<samples.length;i++) {
      this.chunk[this.offset++]=samples[i]
      if (this.offset===this.chunk.length) {
        this.port.postMessage(this.chunk)
        this.offset=0
      }
    }
    return true
  }
}
registerProcessor('voice-meter',VoiceMeter)
