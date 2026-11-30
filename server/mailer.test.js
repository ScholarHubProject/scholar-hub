const test = require("node:test");
const assert = require("node:assert");

const mailer = require("./mailer");

test("isMailConfigured accepts Brevo with or without explicit MAIL_FROM", () => {
  assert.equal(mailer.isMailConfigured({ BREVO_API_KEY: "xkeysib-test" }), true);
  assert.equal(
    mailer.isMailConfigured({
      BREVO_API_KEY: '"xkeysib-test"',
      MAIL_FROM: "ScholarHub <office@gmail.com>",
    }),
    true
  );
  assert.equal(mailer.isMailConfigured({}), false);
});

test("buildActionUrl uses APP_URL first and falls back to request baseUrl", () => {
  assert.equal(
    mailer.buildActionUrl("/reset-password", "abc 123", {
      appUrl: "https://campus.netlify.app/",
      baseUrl: "http://localhost:5173/",
    }),
    "https://campus.netlify.app/reset-password?token=abc%20123"
  );

  assert.equal(
    mailer.buildActionUrl("/reset-password", "tok", {
      appUrl: "",
      baseUrl: "https://psuscholarhub.netlify.app/",
    }),
    "https://psuscholarhub.netlify.app/reset-password?token=tok"
  );
});

test("sendPasswordResetEmail auto-discovers verified Brevo sender when MAIL_FROM is unset", async () => {
  const calls = [];
  const mockFetch = async (url, options = {}) => {
    calls.push({ url, options });

    if (url.endsWith("/v3/senders")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          senders: [
            { name: "Unverified", email: "pending@gmail.com", active: false },
            { name: "PSU Office", email: "psu.scholarhub@gmail.com", active: true },
          ],
        }),
      };
    }

    return {
      ok: true,
      status: 201,
      text: async () => '{"messageId":"<1>"}',
    };
  };

  const result = await mailer.sendPasswordResetEmail(
    {
      to: "student@gmail.com",
      name: "Juan",
      rawToken: "token123",
      baseUrl: "https://psuscholarhub.netlify.app",
    },
    {
      env: { BREVO_API_KEY: ' "xkeysib-live-key" ' },
      fetchImpl: mockFetch,
    }
  );

  assert.equal(result.sent, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, "https://api.brevo.com/v3/senders");
  assert.equal(calls[0].options.headers["api-key"], "xkeysib-live-key");

  const payload = JSON.parse(calls[1].options.body);
  assert.deepEqual(payload.sender, {
    name: "ScholarHub",
    email: "psu.scholarhub@gmail.com",
  });
  assert.match(
    payload.htmlContent,
    /https:\/\/psuscholarhub\.netlify\.app\/reset-password\?token=token123/
  );
});
