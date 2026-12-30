import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  inspectApplicationForm,
  isReadOnlyRequest,
  chooseApplyLink,
} from '../src/form-inspection/inspect';
import {
  createPublicGet,
  type PublicResponse,
} from '../src/form-inspection/public-get';

const root = 'https://jobs.lever.co/example/test';
const body = `
<!doctype html><html><body><h1>Apply</h1>
<form action="https://jobs.lever.co/example/submit" method="post">
<label for="first">First name *</label><input id="first" name="first_name" required autocomplete="given-name">
<label>Email <input type="email" name="email" required value="do-not-store@example.com"></label>
<label>Resume/CV <input type="file" name="resume"></label>
<label>Location <select name="location"><option value="">Choose</option><option value="chicago">Chicago</option></select></label>
<fieldset><legend>Authorized to work?</legend><label>Yes <input type="radio" name="auth" value="yes" required></label><label>No <input type="radio" name="auth" value="no"></label></fieldset>
<label>Tell us about your React experience <textarea maxlength="500"></textarea></label>
<label><input type="checkbox" name="consent"> I agree</label>
<input type="hidden" name="token" value="NEVER_STORE">
<input type="password" hidden value="NEVER_STORE">
<input hidden name="not_visible">
<button type="submit">Submit application</button>
</form>
<script>
const node=document.createElement('label');node.textContent='GitHub URL ';const input=document.createElement('input');input.type='url';node.append(input);document.querySelector('form').append(node);
fetch('/write',{method:'POST',body:'NEVER_SEND'}).catch(()=>{});
fetch('http://127.0.0.1/private').catch(()=>{});
</script></body></html>`;
function response(url: string, text: string): PublicResponse {
  return {
    url,
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
    body: Buffer.from(text),
  };
}
test('read-only Chromium inspects the rendered form and groups choices without sending POST or local requests', async () => {
  const urls: string[] = [];
  const result = await inspectApplicationForm(root, async (url) => {
    urls.push(url);
    return response(url, body);
  });
  assert.equal(result.provider, 'LEVER');
  assert.equal(result.fields.length, 8);
  assert.equal(result.fields.find((f) => f.kind === 'EMAIL')?.existing, true);
  assert.equal(
    result.fields.find((f) => f.kind === 'RADIO')?.options.length,
    2
  );
  assert.equal(
    result.fields.find((f) => f.kind === 'RADIO')?.label,
    'Authorized to work?'
  );
  assert.equal(
    result.fields.find((f) => f.kind === 'TEXTAREA')?.maxLength,
    500
  );
  assert.ok(result.fields.some((f) => f.kind === 'URL'));
  assert.ok(result.controls.some((c) => c.kind === 'SUBMIT'));
  assert.ok(!JSON.stringify(result).includes('do-not-store'));
  assert.ok(!JSON.stringify(result).includes('NEVER_STORE'));
  assert.ok(
    !urls.some(
      (url) =>
        url.includes('/write') ||
        url.includes('127.0.0.1') ||
        url.endsWith('/submit')
    )
  );
});
test('provider application links are followed only if unique, and GET only', async () => {
  assert.equal(chooseApplyLink(root, [root + '/apply']), root + '/apply');
  assert.equal(
    chooseApplyLink(root, [root + '/apply', root + '/other']),
    root + '/apply'
  );
  assert.equal(
    chooseApplyLink(root, [root + '/apply', root + '/another/apply']),
    null
  );
  assert.equal(chooseApplyLink(root, ['http://127.0.0.1/']), null);
  assert.equal(isReadOnlyRequest('POST', 'fetch', root, root), false);
  assert.equal(
    isReadOnlyRequest(
      'GET',
      'document',
      'https://jobs.lever.co.evil.example/path',
      root
    ),
    false
  );
  const result = await inspectApplicationForm(root, async (url) =>
    response(
      url,
      url === root
        ? '<a href="/example/test/apply">Apply for this job</a>'
        : body
    )
  );
  assert.equal(result.finalUrl, root + '/apply');
  assert.ok(result.fields.length);
});
test('Greenhouse and Ashby adapters recognize exact fallback machine labels and custom controls expose unknown choices', async () => {
  for (const [url, provider, inputName] of [
    [
      'https://boards.greenhouse.io/example/jobs/123',
      'GREENHOUSE',
      'job_application[first_name]',
    ],
    ['https://jobs.ashbyhq.com/example/123/application', 'ASHBY', 'firstName'],
  ] as const) {
    const result = await inspectApplicationForm(url, async (u) =>
      response(
        u,
        `<input name="${inputName}" required><label>Custom choice <input role="combobox" type="text"></label>`
      )
    );
    assert.equal(result.provider, provider);
    assert.equal(result.fields[0].label, 'First name');
    assert.equal(result.fields[1].kind, 'SELECT');
    assert.equal(result.fields[1].optionsUnknown, true);
  }
});
test('sign-in page is a partial inspection; no credentials are captured', async () => {
  const result = await inspectApplicationForm(
    'https://jobs.ashbyhq.com/example/id',
    async (url) =>
      response(
        url,
        '<h1>Sign in to apply</h1><label>Password<input type="password" value="secret"></label>'
      )
  );
  assert.equal(result.provider, 'ASHBY');
  assert.equal(result.fields.length, 0);
  assert.ok(result.partial);
  assert.ok(result.warnings.some((w) => w.includes('Sign-in')));
});
test('pinned GET rejects a private redirect before connecting and refuses mixed public/private DNS', async () => {
  let calls = 0;
  const get = createPublicGet(Date.now() + 10000, {
    resolve: async (host) =>
      host === 'internal.example'
        ? [{ address: '127.0.0.1', family: 4 }]
        : [{ address: '8.8.8.8', family: 4 }],
    request: async () => {
      calls++;
      return {
        status: 302,
        headers: { location: 'https://internal.example/form' },
        body: Buffer.alloc(0),
      };
    },
  });
  await assert.rejects(get(root), /non-public/);
  assert.equal(calls, 1);
  const mixed = createPublicGet(Date.now() + 10000, {
    resolve: async () => [
      { address: '8.8.8.8', family: 4 },
      { address: '10.0.0.1', family: 4 },
    ],
    request: async () => {
      throw new Error('must not connect');
    },
  });
  await assert.rejects(mixed(root), /non-public/);
});

test('Greenhouse screenshot-derived inventory reads custom options, hidden attachments and manual-only fields without clicking', async () => {
  const url = 'https://job-boards.greenhouse.io/example/jobs/123';
  const result = await inspectApplicationForm(url, async (u) =>
    response(
      u,
      `<!doctype html><form>
    <label for="first">First Name *</label><input id="first" required>
    <label for="last">Last Name *</label><input id="last" required>
    <label for="email">Email *</label><input type="email" id="email" required>
    <div><label for="country">Country *</label><input role="combobox" id="country" aria-controls="countries" aria-required="true">
    <div id="countries" role="listbox"><div role="option" data-value="us">🇺🇸 United States +1</div><div role="option" data-value="ca">Canada +1</div></div>
    <label for="phone">Phone *</label><input type="tel" id="phone" required></div>
    <div><p>Resume/CV *</p><input id="resume" name="resume" type="file" hidden><button type="button">Attach</button></div>
    <div><p>Cover Letter</p><input id="cover_letter" name="cover_letter" type="file" hidden><button type="button">Attach</button></div>
    <label for="event">What's one of the best live events you've attended? *</label><input id="event" required>
    <label for="area">Do you currently live in the greater Chicago area? *</label><input id="area" role="combobox" aria-required="true">
    <label for="hybrid">We are in office 3 days per week (Tuesday-Thursday). Please confirm if you are open to that hybrid schedule. *</label><input id="hybrid" role="combobox" aria-required="true">
    <label for="salary">What are your compensation expectations? *</label><input id="salary" required>
    <label for="auth">Are you currently eligible to work in the United States?</label><input id="auth" role="combobox">
    <label for="visa">Do you now, or in the future, require visa sponsorship to continue working in the United States?</label><input id="visa" role="combobox">
    <label for="address">Primary Address *</label><input id="address" required>
    <label for="source">How did you hear about us? *</label><input id="source" role="combobox" aria-required="true" aria-controls="sources"><div id="sources" role="listbox"><div role="option">LinkedIn</div><div role="option">Other Job Board (Please Specify Below)</div></div>
    <label for="other">Additional Information:</label><input id="other">
    <h2>U.S. Standard Demographic Questions</h2>
    <label for="gender">Gender identity</label><input id="gender" role="combobox" aria-controls="genders"><div id="genders" role="listbox" aria-multiselectable="true"><div role="option" aria-selected="true">EXAMPLE_PRIVATE_VALUE</div></div>
    <label>Racial/ethnic background <input role="combobox"></label>
    <label>Sexual orientation <input role="combobox"></label>
    <label>Do you identify as transgender? <input role="combobox"></label>
    <label>Disability <input role="combobox"></label>
    <label>Veteran status <input role="combobox"></label>
    <button type="submit">Submit application</button></form>`
    )
  );
  assert.equal(result.provider, 'GREENHOUSE');
  assert.equal(result.fields.length, 22);
  const country = result.fields.find((f) => f.label.startsWith('Country'))!;
  assert.equal(country.phoneCountry, true);
  assert.equal(country.kind, 'SELECT');
  assert.equal(country.options.length, 2);
  assert.equal(result.fields.filter((f) => f.kind === 'FILE').length, 2);
  assert.equal(
    result.fields.find((f) => f.kind === 'FILE' && f.label === 'Resume/CV')
      ?.required,
    true
  );
  assert.equal(
    result.fields.find((f) => f.kind === 'FILE' && f.label === 'Cover letter')
      ?.required,
    false
  );
  assert.ok(!result.fields.some((f) => f.label.endsWith('*')));

  assert.equal(
    result.fields.find((f) => f.label.includes('greater Chicago'))
      ?.optionsUnknown,
    true
  );
  assert.equal(
    result.fields.find((f) => f.label.includes('hear about'))?.options[1].label,
    'Other Job Board (Please Specify Below)'
  );
  assert.equal(result.fields.filter((f) => f.manualOnly).length, 6);
  assert.deepEqual(
    result.fields.find((f) => f.label === 'Gender identity')?.selected,
    []
  );
  assert.equal(result.controls.filter((c) => c.kind === 'SUBMIT').length, 1);
});
