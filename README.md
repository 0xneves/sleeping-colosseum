# Sleeping Colosseum

A night-time walk through a moonlit stone ruin, drawn with WebGPU.

![A walled stone courtyard under stars, with carved glyph stones and ferns](docs/img/labyrinth.jpg)
![A moonlit colonnaded hall with a shaft of light, hanging vines and ferns](docs/img/hall.jpg)
![Close-up of two leaning carved glyph stones with ferns and small flowers](docs/img/detail.jpg)
![A moonlit stone amphitheatre with curved mossy tiers, arched walls and fallen masonry under a starry sky](docs/img/arena.jpg)

## Play

Download [`releases/sleeping-colosseum.html`](releases/sleeping-colosseum.html) and open it in Chrome or another WebGPU browser. One self-contained file, 177 KB, no network.

## How it works

- A labyrinth generated from a seed.
- Built room by room around the walker, while walking.
- Signed-distance shapes turned into a mesh on the GPU.
