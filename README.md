# dhruv-ahuja.github.io 
[![CI](https://github.com/dhruv-ahuja/dhruv-ahuja.github.io/actions/workflows/pages/pages-build-deployment/badge.svg)](https://github.com/dhruv-ahuja/dhruv-ahuja.github.io/actions/workflows/pages/pages-build-deployment)


My personal website, made using Zola. Uses my [fork](https://github.com/dhruv-ahuja/apollo-custom/tree/main) of the [Apollo](https://github.com/not-matthias/apollo) theme. 

Local development uses Zola 0.20.0, matching GitHub Pages. Run `zola serve` with that Homebrew version.

## Link previews

GitHub Pages renders the 1200 × 630 cards before building the site. To preview them locally, check out the Apollo submodule and run `pipx run scripts/social-cards.py` or `uv run scripts/social-cards.py` with Google Chrome installed. Then run `zola build`.

Edit [the card layout](scripts/social-card.html) to change the design. The site and cards use bundled Charter webfonts, including the original Bitstream license, for consistent typography across operating systems. Excerpts default to each page’s description. Set `social_excerpt` under `[extra]` to supply a different excerpt. Zola uses the checked-in homepage card when a generated image is missing. For a custom post image, set `social_image` and `social_image_alt` under `[extra]` in the post.
