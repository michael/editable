# create-editable

Sets up a new [Editable](https://editable.website) website:

```sh
pnpm create editable
```

It asks for a folder, your site's language, an admin password, and where the site will run (Fly.io, your own server, Docker Compose, or decide later). Then it does what the manual's [Quickstart](https://github.com/michael/editable#quickstart) describes:

- clones the latest `stable` release, keeping Editable as the `upstream` remote, on a `main` branch of your own
- writes `.env` with your password and language
- for Fly.io, names your app in `fly.toml`
- runs `pnpm install` and prints the next steps for your deploy target

Nothing is generated or rewritten, so your site upgrades like any other Editable checkout: `git fetch upstream && git merge upstream/stable`.

Run `pnpm create editable --help` for the options that skip the questions.
