const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

test('verification CSV escapes text and prevents formula interpretation', async () => {
  const { csvText } = await import('../community-list.js');
  assert.equal(csvText([['Name, suffix','With "quotes"'],['=A1','  +SUM(1,2)']]),
    '"Name, suffix","With ""quotes"""\r\n"\'=A1","\'  +SUM(1,2)"');
  assert.equal(csvText([['\tformula','@name','plain']]),'"\'\tformula","\'@name","plain"');
});

test('each severity badge has readable foreground contrast', () => {
  const styles = readFileSync(join(__dirname, '..', 'styles.css'), 'utf8');
  const badges = [...styles.matchAll(/\.age-(?:paid|upcoming|due_soon|overdue_30|overdue_60|overdue_61|waived)\s*\{\s*background:\s*(#[0-9a-f]+);\s*color:\s*(#[0-9a-f]+)/gi)];
  assert.equal(badges.length, 7);
  const luminance = color => {
    let hex = color.slice(1);
    if(hex.length===3)hex=hex.split('').map(c=>c+c).join('');
    const rgb=hex.match(/../g).map(v=>parseInt(v,16)/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4);
    return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;
  };
  for(const [, background, foreground] of badges) {
    const values=[luminance(background),luminance(foreground)].sort((a,b)=>b-a);
    assert.ok((values[0]+.05)/(values[1]+.05)>=4.5);
  }
});
