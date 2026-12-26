import { conversation } from "./public/voice.js";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
let mic, speech, status;
const submitted = [];
const browser = {
  SpeechRecognition: class {
    start() {
      mic = this;
      this.onstart();
    }
    abort() {
      this.onend();
    }
  },
  SpeechSynthesisUtterance: class {
    constructor(text) {
      this.text = text;
    }
  },
  speechSynthesis: {
    speak(s) {
      speech = s;
    },
    cancel() {},
  },
};
const voice = conversation(
  browser,
  (_, s) => (status = s),
  (value) => submitted.push(value),
);
function hear(transcript) {
  const result = [{ transcript }];
  result.isFinal = true;
  mic.onresult({ results: [result] });
  mic.onend();
}
voice.start("Hi");
assert.equal(mic, undefined);
speech.onend();
await wait(500);
hear("spicy dosa");
assert.deepEqual(submitted, ["spicy dosa"]);
voice.reply("₹272 · 18 min. Say yes.", true);
assert.match(speech.text, /272 rupees.*18 minutes/);
speech.onend();
await wait(500);
hear("yes");
voice.reply("Order placed!", false);
speech.onend();
assert.equal(voice.active, false);
voice.start();
voice.stop();
hear("yes");
assert.deepEqual(submitted, ["spicy dosa", "yes"]);
voice.start();
mic.onerror({ error: "not-allowed" });
assert.equal(voice.active, false);
assert.match(status, /Allow microphone/);
console.log("Simulated voice flow passed");
