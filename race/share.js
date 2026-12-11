// The share card for a finished race. A module beside the race's classic scripts: it reads the finished
// match from window.raceResult() and draws the card in the page. Nothing is sent anywhere.
import { raceCard } from '../src/share/model.js';
import { createShare, shareHtml } from '../src/share/panel.js';

const host = document.getElementById('share-result');
host.insertAdjacentHTML('beforeend', shareHtml({ button: 'btn', wide: 'Link preview', tall: 'Story' }));
const share = createShare({
  host,
  getModel: () => { const result = window.raceResult && window.raceResult(); return result ? raceCard(result) : null; },
  words: { share: 'Share image', save: 'Download PNG', copy: 'Copy link', saved: 'Image saved', copied: 'Link copied', failed: 'Could not make the image' },
});
document.getElementById('share-open').hidden = false;
// A rematch or leaving ends the summary: put the panel away with it.
new MutationObserver(() => { if (document.body.dataset.view !== 'over') share.close(); })
  .observe(document.body, { attributes: true, attributeFilter: ['data-view'] });
