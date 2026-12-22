// The page of blind games (<main data-id="game">), and the page of one ending (data-id="kqk"). '#resume' goes on with
// the unfinished game: Resume on another page's setup leads here.
import * as play from '../../src/views/play.js';
import { boot } from './boot.js';

const id = document.getElementById('main').dataset.id;
const resume = location.hash === '#resume';
if (resume) history.replaceState(null, '', location.pathname + location.search);
boot('play', play, { ...(id === 'game' ? { mode: 'game' } : { id }), resume });   // not what was played last: the address decides
