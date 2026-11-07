import test from 'node:test';
import assert from 'node:assert/strict';
import { htmlText } from '../scripts/html-text.mjs';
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
