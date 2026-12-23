// Authored text and reduced structures from the public URLs in reading-pages.json.
// data-read is the independent list of expected blocks in document order.
// Every unmarked block, including all controls and drafts, must stay local.
export const sites = {
  bbc: `
    <main id="bbc-main"><article>
      <div data-component="headline-block"><h1 data-read>How trains cross the mountains</h1></div>
      <div data-component="byline-block"><button>Save this story</button></div>
      <div data-component="text-block"><p data-read>The morning service climbs through the valley.</p></div>
      <div data-component="image-block"><figure><img alt="Train"><figcaption>Photo credit</figcaption></figure></div>
      <div data-component="text-block"><p data-read>A <a href="/news/rail">new tunnel</a> cuts the journey in half.</p></div>
    </article><aside data-testid="alaska-section-outer">
      <p data-testid="card-description">These unrelated recommendations are deliberately longer than the entire news article so that picking the biggest text block alone cannot pass this check.</p>
    </aside></main>`,
  wikipedia: `
    <main id="content"><nav><li>Contents</li></nav><div id="mw-content-text"><section>
      <p data-read><b>Retrieval practice</b> supports <a href="/wiki/Memory">memory</a>.<sup class="reference"><a href="#cite_note-1">[1]</a></sup> A later test can help.</p>
      <div class="mw-heading"><h2 data-read>Evidence</h2><span><a href="/edit">edit</a></span></div>
      <p data-read>Recall is tested again after a delay.</p>
      <ol class="references"><li data-read><a href="#cite_ref-1">↑</a> See <i data-address>www.example.org</i> for the study.</li></ol>
    </section></div></main>`,
  mdn: `
    <main id="content"><h1 data-read>Using array methods</h1>
      <details class="baseline-indicator"><summary>Browser support</summary>
        <div><p>Hidden compatibility note</p><ul><li>Learn more</li></ul></div>
      </details>
      <section class="content-section">
        <p data-read>Calling <strong><code>map()</code></strong> on an <a href="/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array"><code>Array</code></a> gives you a new list.</p>
        <pre><code>const localOnly = values.map(x =&gt; x + 1)</code></pre>
        <p data-read>The original list keeps its previous values.</p>
      </section><aside><li>Browser compatibility</li></aside></main>`,
  python: `
    <div role="main" id="main-outlet">
      <div id="topic-title"><h1 data-read><a href="/t/example">Reading a value twice</a></h1></div>
      <div itemtype="https://schema.org/QAPage"><div itemprop="mainEntity">
        <div class="topic-body crawler-post" data-qa-question="true"><div class="post" itemprop="text">
          <p data-read>Why does the program ask for a second value?</p>
          <pre data-code-wrap="python"><code>private_example = input()</code></pre>
          <p data-read>I expected only one prompt.</p>
        </div></div>
        <div class="topic-body crawler-post" itemprop="suggestedAnswer"><div class="post" itemprop="text">
          <aside class="quote"><blockquote><p>I expected only one prompt.</p></blockquote></aside>
          <p data-read>Move the prompt outside the loop.</p>
        </div></div>
      </div></div><div contenteditable="true"><p>Private draft answer</p></div>
    </div>`,
  bayern: `
    <main id="content"><div><p><time>Montag um zehn Uhr</time></p>
      <h1 data-read>Der FC Bayern startet in die Rückrunde</h1>
      <div class="content-block-markdown"><div>
        <p data-read>Die Mannschaft trifft im <a href="/de/spiele">Heimspiel</a> auf Bremen.</p>
      </div></div>
      <div class="content-block-singleteaser"><a href="/de/news"><article><p>Weitere Nachrichten aus München</p></article></a></div>
      <div class="content-block-markdown"><h2 data-read>Vor dem Anpfiff</h2>
        <p data-read>Der Trainer spricht über die Vorbereitung auf das nächste Spiel.</p>
      </div><p>Diesen Artikel teilen</p>
    </div></main>`,
  bild: `
    <main id="main"><article>
      <h2 data-read class="document-title"><span class="kicker">München</span><span>: </span><span class="headline">Neue Aufstellung</span></h2>
      <div class="document_author"><a href="/autor"><div><p>Redaktion</p></div></a></div>
      <div class="article-body">
        <div class="tts-player-wrapper"><button>Vorlesen</button></div>
        <p data-read>Beim <b>Training</b> der <a href="/sport"><b>Profis</b></a> fehlt ein Spieler.</p>
        <figure><button aria-label="Bild in Galerie öffnen">Galerie</button>
          <figcaption><p data-read>Die Spieler stehen auf dem Rasen.</p></figcaption></figure>
        <h3 data-read>Was sich am Samstag ändert</h3>
        <p data-read>Nach der Pause kommt ein weiterer Stürmer ins Spiel.</p>
      </div><p class="article-content-user-report">Fehler melden</p>
      <div class="mtl"><p>Unser Preisvergleich</p></div>
    </article></main>`,
  zdfheute: `
    <main><div><h2 data-read><span>Fußball</span><span>: </span><span>Die Saison beginnt</span></h2>
      <div data-testid="author-line"><p>von der Redaktion</p></div>
      <p data-read>Der erste Spieltag steht bevor.</p></div>
      <div><p>Anzeige</p></div>
      <div data-testid="text-module">
        <div><p data-read>In <a data-testid="richtext-link" href="/thema/bayern">München</a> ist die Vorfreude groß.</p></div>
        <figure><div data-testid="player"><button>Abspielen</button></div>
          <figcaption><p data-read>Der Bericht zeigt das Training der Mannschaft.</p></figcaption></figure>
        <figure><blockquote><p data-read>Wir wollen jedes Spiel gewinnen.</p></blockquote></figure>
        <div><p data-read>Am Sonntag steht das erste Auswärtsspiel an.</p></div>
        <div><h2>Jetzt anmelden</h2><form><input value="private"></form></div>
      </div>
      <section data-testid="highlight-cluster"><article data-testid="highlight-teaser"><h3>Andere Sportnachrichten</h3></article></section>
    </main>`,
  zdf: `
    <main><div data-testid="hero"><h1 data-read data-testid="collection-title">Erinnerungen an früher</h1>
      <ul><li>Reportage</li></ul><p data-read data-testid="short-description">Was macht uns glücklich?</p></div>
      <div role="tabpanel" data-state="inactive" id="hidden-content-Details" hidden><section tabindex="0"><div>Verborgene Informationen</div></section></div>
      <div role="tabpanel" data-state="active" id="tab-content-Details"><div><section tabindex="0">
        <div data-read>Musik erinnert uns an unsere Kindheit.</div>
        <h3 data-read>Die Kraft der Erinnerung</h3>
        <div data-read>Ein <a href="/wissen">Experiment</a> zeigt die Wirkung von Gerüchen.</div>
        <div><div data-testid="metadata-tags-teaser">Sendetermin</div></div>
      </section></div></div>
    </main>`,
  instagram: `
    <link rel="canonical" href="https://www.instagram.com/fcbayern/p/Dg7z0_wBHWz/">
    <main role="main"><span dir="auto"><div>
      <div><a href="/fcbayern/" role="link">fcbayern</a><span><time datetime="2026-12-14">1d</time></span></div>
      <span data-read>Das letzte Heimspiel steht an!<br><br>Wir sehen uns in München.</span>
    </div></span>
    <span dir="auto"><div><div><a href="/fan/" role="link">fan</a>
      <a href="/p/Dg7z0_wBHWz/c/1/"><time>1h</time></a></div><span>Ein Kommentar zum Spiel</span></div></span>
    <div role="textbox" contenteditable="true"><p>Privater Entwurf</p></div></main>`,
};
