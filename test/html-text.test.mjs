import test from 'node:test';
import assert from 'node:assert/strict';
import { htmlText, linkTextChars } from '../scripts/html-text.mjs';
import { draft } from '../scripts/intake.mjs';
import { INTAKE_PHI } from '../scripts/curate.mjs';

test('HTML hidden blocks never become curator source quotations', () => {
  const html = '<title>hidden-title</title><style>hidden-style</style><!--hidden-comment--><textarea>hidden-input</textarea><noscript>hidden-fallback</noscript><p>Texte professionnel public sur la documentation des soins et les obligations professionnelles du pharmacien.</p><SCRIPT>hidden-unclosed';
  const text = htmlText(html);
  assert.doesNotMatch(text, /hidden-/);
  assert.match(text, /Texte professionnel/);
  const payload = draft({ name: 'html-test', source: 'https://www.opq.org/documentation/', text, mediaType: 'text/html' });
  assert.doesNotMatch(JSON.stringify(payload), /hidden-/);
});

test('unclosed non-evidence blocks and comments fail closed', () => {
  for (const tag of ['script', 'style', 'title', 'textarea', 'noscript']) {
    assert.equal(htmlText(`<p>Visible</p><${tag} data-x="a">hidden` ).trim(), 'Visible');
  }
  assert.equal(htmlText('Visible<!--hidden').trim(), 'Visible');
});

test('hidden templates and iframe content are excluded without deleting prose comparisons', () => {
  const text = htmlText('<template>hidden-template</template><iframe srcdoc="<p>hidden-frame</p>">hidden-fallback</iframe><p>dose < 5 mg and title > 2</p>');
  assert.doesNotMatch(text, /hidden-/);
  assert.equal(text.trim(), 'dose < 5 mg and title > 2');
  assert.match(htmlText('<p title="a > b">Visible</p>'), /Visible/);
});

test('HTML numeric entities cannot conceal synthetic NAM from intake privacy screening', () => {
  for (const encoded of ['ABCD&#49;2345678', 'ABCD&#x31;2345678', 'ABCD&#X000031;2345678', 'ABCD&#49;&#50;&#51;&#52;&#53;&#54;&#55;&#56;']) {
    const text = htmlText(`<p>Document professionnel synthétique pour vérifier la confidentialité. NAM&nbsp;${encoded}</p>`);
    assert.match(text, /NAM\sABCD12345678/);
    assert.equal(INTAKE_PHI.test(text), true);
    assert.throws(() => draft({ name: 'synthetic-html', source: 'https://www.opq.org/documentation/', text, mediaType: 'text/html' }), /Possible PHI/);
  }
});

test('HTML entities decode once after stripping, without reparsing quoted fake tags', () => {
  const text = htmlText('<p>&lt;script&gt;quoted evidence&lt;/script&gt; &lt;b&gt;literal&lt;/b&gt; dose &lt; 5 mg and titre &gt; 2 &amp; &quot;quoted&quot; &apos;texte&apos;</p>');
  assert.equal(text.trim(), '<script>quoted evidence</script> <b>literal</b> dose < 5 mg and titre > 2 & "quoted" \'texte\'');
  assert.equal(htmlText('&amp;lt;script&amp;gt;'), '&lt;script&gt;');
  assert.equal(htmlText('&nbsp;&ensp;&emsp;&thinsp;&Tab;&NewLine;&colon;&num;&sol;&rsquo;&ndash;'), '\u00a0\u2002\u2003\u2009\t\n:#/\u2019\u2013');
  assert.equal(htmlText('&#65; &#x1F9EA; &#0; &#xD800; &#1114112; &unknown; &constructor;'), 'A 🧪 � � � &unknown; &constructor;');
});

test('headings, paragraphs, list items and table cells keep their boundaries', () => {
  const text = htmlText('<h2>Section</h2><p>Premier paragraphe.</p><ul><li>Item un</li><li>Item deux</li></ul><table><tr><th>Critère</th><th>Valeur</th></tr><tr><td>Clairance</td><td>30 mL/min</td></tr></table>');
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
  assert.deepEqual(lines, ['Section', 'Premier paragraphe.', 'Item un', 'Item deux', 'Critère\tValeur', 'Clairance\t30 mL/min']);
  // Deterministic: identical bytes render identically, and comparison operators stay literal text.
  assert.equal(htmlText('<p>dose < 5 mg</p>'), htmlText('<p>dose < 5 mg</p>'));
  assert.match(htmlText('<p>dose < 5 mg et titre > 2</p>'), /dose < 5 mg et titre > 2/);
});

test('quoted attribute values never leak into evidence text', () => {
  // `[^>]*` attribute skipping used to cut `<p title="dose > 5">` at the attribute `>` and leave
  // `5">` as if it were source prose, so a passage could quote markup debris.
  assert.equal(htmlText('<p title="dose > 5">Ne pas administrer.</p>').trim(), 'Ne pas administrer.');
  assert.equal(htmlText('<div class="a > b" data-x=\'c > d\'>Texte</div>').trim(), 'Texte');
  assert.equal(htmlText('<a title="x > y" href="/z">Lien</a>').trim(), 'Lien');
  assert.doesNotMatch(htmlText('<p title="dose > 5">Ne pas administrer.</p>'), /5">/);
  assert.equal(linkTextChars('<a title="a > b" href="/x">Lien</a>'), 4);
});

test('elements marked hidden are not evidence, including nested same-name elements', () => {
  assert.equal(htmlText('<div hidden>Ancienne règle : administrer.</div><p>Règle actuelle : ne pas administrer.</p>').trim(), 'Règle actuelle : ne pas administrer.');
  assert.equal(htmlText('<div hidden><div>obsolète</div>encore obsolète</div><p>Visible.</p>').trim(), 'Visible.');
  assert.equal(htmlText('<p hidden="">Caché</p><p>Visible</p>').trim(), 'Visible');
  assert.equal(htmlText('<div hidden>unclosed hidden text').trim(), '');
  // Void and self-closing elements have no content, so nothing after them is removed.
  assert.equal(htmlText('<img hidden src="/x">Visible texte.').trim(), 'Visible texte.');
  assert.equal(htmlText('<input hidden/><br hidden>Visible texte.').trim(), 'Visible texte.');
  // A `hidden` word in ordinary prose or a class name is not the attribute.
  assert.equal(htmlText('<p>Le champ hidden est visible.</p>').trim(), 'Le champ hidden est visible.');
  assert.equal(htmlText('<p class="hidden-note">Visible</p>').trim(), 'Visible');
});

test('link density measures catalogue text, not prose', () => {
  const catalogue = '<nav><a href="/a">Accueil</a><a href="/b">Documentation</a><a href="/c">Formation</a></nav>';
  assert.ok(linkTextChars(catalogue) > 20);
  assert.equal(linkTextChars('<p>Aucun lien dans ce paragraphe.</p>'), 0);
  assert.equal(linkTextChars('<a href="/x">Lien</a><p>Texte</p>'), 4);
});
