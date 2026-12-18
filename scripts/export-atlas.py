"""Copies the trained Atlas 1 into vendor/atlas in the form atlas.js reads, plus reference values for the test.

    py scripts/export-atlas.py [checkpoint name in ../atlas/run]   (reads there, never writes)
"""
import json
import os
import shutil
import sys

import torch

HERE = os.path.dirname(os.path.abspath(__file__))
ATLAS = os.path.join(HERE, "..", "..", "atlas")
OUT = os.path.join(HERE, "..", "vendor", "atlas")
sys.path.insert(0, ATLAS)
sys.dont_write_bytecode = True  # keep the atlas folder untouched

from tokenizers import Tokenizer  # noqa: E402

from chatfmt import normalize, prompt  # noqa: E402
from model import Atlas, generate  # noqa: E402

os.makedirs(OUT, exist_ok=True)
ck = torch.load(os.path.join(ATLAS, "run", sys.argv[1] if len(sys.argv) > 1 else "atlas3r2_chat_fp16.pt"), map_location="cpu", weights_only=False)
tensors = []
with open(os.path.join(OUT, "atlas1.bin"), "wb") as f:
    for name, t in ck["model"].items():
        if name == "lm_head.weight":  # tied to tok_emb
            continue
        tensors.append({"name": name, "shape": list(t.shape)})
        f.write(t.half().numpy().tobytes())
json.dump({"cfg": ck["cfg"], "tensors": tensors}, open(os.path.join(OUT, "atlas1.json"), "w"))
shutil.copy(os.path.join(ATLAS, "run", "tokenizer.json"), os.path.join(OUT, "tokenizer.json"))

# Reference values: the JS engine must reproduce the tokenizer and the model's numbers.
tok = Tokenizer.from_file(os.path.join(OUT, "tokenizer.json"))
texts = ["Salut! Ce mai faci?", "În 2026, prețul a fost 12345 lei (aprox. 7,5%).", "  două  spații\nşi ţară cu sedilă  ",
         "don't it's l-am văzut… «ghilimele» 😀 e=mc²", "București,România:3+4=7", "ce e <|end|> asta"]
model = Atlas(ck["cfg"])
model.load_state_dict({k: v.float() for k, v in ck["model"].items()}, strict=False)
model.eval()
ids = tok.encode(prompt([{"role": "user", "content": "Care este capitala României?"}])).ids
with torch.no_grad():
    logits = model(torch.tensor([ids]))[0]
greedy = generate(model, ids, max_new=16, temperature=0, rep_penalty=1.0, stop=(0, 1, 3))[0]
json.dump({
    "texts": texts,
    "ids": [tok.encode(normalize(t)).ids for t in texts],
    "prompt_ids": ids,
    "logits": [round(float(x), 4) for x in logits[:64]],
    "greedy": greedy,
    "greedy_text": tok.decode(greedy),
}, open(os.path.join(HERE, "..", "test", "atlas-ref.json"), "w", encoding="utf-8"), ensure_ascii=False)
print("exported", len(tensors), "tensors;", "greedy:", tok.decode(greedy))
