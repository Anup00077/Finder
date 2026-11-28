# Finder - Campus Lost and Found

A complete, self-hosted web app. Python standard library only: nothing to install.

## Run it

1. Install Python 3.8 or newer from python.org (on Windows, tick "Add Python to PATH").
2. Unzip this folder, open a terminal inside it, and run:

       python app.py

   (On Mac or Linux use `python3 app.py`.)
3. Open http://localhost:8000 in your browser.

## Make yourself admin

1. In the app, create an account.
2. In a second terminal, in the same folder:

       python app.py make-admin you@example.com

3. Reload the page. The **Admin** tile appears.

Forgotten password: `python app.py reset-password someone@example.com`

## Open it on your phone (same Wi-Fi)

    python app.py --host 0.0.0.0

Find your computer's IP (`ipconfig` on Windows, `ifconfig` or `ip a` elsewhere) and
open `http://THAT-IP:8000` on the phone. Allow Python through the firewall if asked.
Use this only on a network you trust, because the connection is not encrypted.

## Put it online

Use a host that runs Python and gives you HTTPS and permanent file storage.
For example, on PythonAnywhere: upload the folder, create a web app with
"Manual configuration", and put this in its WSGI file (change the path):

    import sys
    sys.path.insert(0, "/home/YOURNAME/finder")
    from app import application

Hosts that erase files on restart will lose your database and photos.

## Optional settings (environment variables)

| Variable              | Effect                                        |
|-----------------------|-----------------------------------------------|
| `FINDER_EMAIL_DOMAIN` | Only allow sign-up with this email domain     |
| `FINDER_DATA`         | Folder for the database and photos            |
| `PORT`                | Port number (default 8000)                    |

Sign-up does not verify that a person owns the email address.

## Customise

| What                         | Where                                  |
|------------------------------|----------------------------------------|
| Home banner photo            | Save your photo as `static/hero.jpg`   |
| Logo                         | `static/logo.svg` (and the PNG icons)  |
| Name, tagline, FAQ text      | Top of `static/app.js`                 |
| Categories                   | `CATEGORIES` in `app.py`               |
| Colours                      | Top of `static/style.css`              |

## Files

    app.py            server, database, accounts, permissions
    static/           the screens (HTML, CSS, JavaScript, images)
    data/             created on first run: database and uploaded photos

**Back up the `data` folder.** It holds everything users submit.
