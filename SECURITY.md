# Security

## Reporting a vulnerability

Report it privately, through GitHub: open this repository's **Security** tab and choose **Report a vulnerability**. Only
the maintainers see the report. We work out the fix with you there before anything is public, so please do not open an
issue or a pull request for it.

Tell us:

- what is affected: a file at `registry.doze-dev.com`, a script or a workflow, and the commit;
- the steps that show the problem;
- what somebody could do with it.

## What counts

The registry decides which programs doze downloads and runs, so what matters most is a way around that:

- a file that doze accepts and that was never signed here, or an index that was changed and still passes;
- a way to have the workflow sign something without write access to a module's repository;
- a way to change a version that is already published;
- the private key, or any other secret, in a log, a commit or a file that is served.

[What a signature does not tell you](docs/how-it-works.md#what-a-signature-does-not-tell-you) lists limits we know of. A
fault in a module itself goes to its repository, [doze-cloud](https://github.com/doze-dev/doze-cloud/security) or
[doze-broker](https://github.com/doze-dev/doze-broker/security).
