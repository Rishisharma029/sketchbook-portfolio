const pages = {
  terms: {
    title: 'Terms & Conditions',
    intro: 'Rishi Sharma runs Studio Archive from India. These terms explain how to use the archive, make an offer and request a commission.',
    sections: [
      ['Using the archive', 'You can browse public sketchbooks, share links and comment on drawings. Keep feedback respectful. Do not impersonate an artist, post private information, send spam, scrape the archive or try to access locked work. Studio may remove abusive comments and restrict misuse.'],
      ['Publishing artwork', 'Only upload work you own or have permission to share. You keep your rights. You allow Studio Archive to store the work, create previews and display it according to your visibility settings. New pages carry a permanent artist credit and image code. Public records may appear in search engines.'],
      ['Offers and commissions', 'An inquiry or offer does not charge you or guarantee a sale. The artist can accept or decline. Before paying, agree in writing on the price, currency, usage rights, delivery, timing and cancellation terms. Studio Archive does not process payments or hold funds. The stated split for completed sales is 80% for the artist and 20% for the platform.'],
      ['Premium and downloads', 'A Premium pass lets you save a book record. For full-size drawings you also need an accepted download offer, the artist’s confirmation of payment and the receipt stored in the same browser. Keep your browser data until you receive your files. Artist signatures stay on the drawings.'],
      ['Problems with an order', 'Contact the studio with the artwork ID and a description of the problem. If you paid an artist directly, contact them about delivery or a refund. These terms do not limit rights that apply under consumer law.'],
    ],
  },
  privacy: {
    title: 'Privacy Policy',
    intro: 'This page explains what Studio Archive collects, where it appears and how to ask for a change.',
    sections: [
      ['Public information', 'Artist credits, public drawings, image IDs and comment text can be seen by other visitors. Public registry pages can be indexed. Keep personal details out of comments. Locking a book cannot recall copies that someone already saved.'],
      ['Inquiries, offers and email', 'The studio receives your name, email and message when you contact us. A book’s editor and the main administrator can see offers, including your contact details and proposed price. Newsletter signup stores your email for studio updates.'],
      ['Browser storage', 'Your browser stores preferences, a visitor ID for likes and comments, and receipts for offers. Studio sessions use tab storage and expire after two hours. Clearing browser data can remove your ability to manage comments or claim paid files.'],
      ['Hosting and security', 'Cloudflare hosts the site and files. Its Turnstile service checks browser signals to reduce spam. The site uses IP addresses for rate limits and records security events. Google Fonts receives browser requests when the typefaces load.'],
      ['Retention', 'Upload history includes account IDs, timestamps and file fingerprints. These records may remain after removal to help resolve disputes. Studio keeps inquiries, subscriptions and offer records while needed to manage them. Daily backup copies and security alerts are scheduled to expire after 31 days.'],
      ['Your choices', 'Use the contact form to unsubscribe or request access, correction or deletion. Include the email or public record involved. We may need to check your identity before making changes.'],
    ],
  },
  rights: {
    title: 'Artwork rights',
    intro: 'Each artist is credited separately. Use the image ID to identify a drawing when asking for permission or reporting a problem.',
    sections: [
      ['Sharing and reuse', 'Share a link to the drawing or book. Unless the law permits your use, ask the rights holder before reproducing, selling, publishing or adapting a work. A purchase or download alone does not transfer copyright. Do not remove artist credits or watermarks.'],
      ['Check a credit', 'Open Details in the sketchbook reader or enter the 12-character signature code in the registry. A record connects an image to a Studio account. It cannot establish who created a work or settle a rights dispute by itself.'],
      ['Report an issue', 'Choose Copyright or credit in the contact form. Include the URL or image ID, your connection to the work, a link to the original if available, and the change you are requesting. Include an email where the studio can follow up.'],
    ],
  },
};
export function PolicyPage({section}:{section:keyof typeof pages}) {
  const page = pages[section];
  return <article className="page-section policy-page">
    <div className="eyebrow">Studio Archive · Updated 1 January 2027</div>
    <h1 className="editorial-heading">{page.title}</h1>
    <p className="body-copy">{page.intro}</p>
    {page.sections.map(([heading,text]) => <section key={heading}>
      <h2>{heading}</h2><p className="body-copy">{text}</p>
    </section>)}
    <div className="page-links">
      <a href="#/commissions">Contact the studio ↗</a>
      <a href="/verify">Verify artwork ↗</a>
      {section !== 'privacy' && <a href="#/privacy">Privacy Policy</a>}
      {section !== 'terms' && <a href="#/terms">Terms &amp; Conditions</a>}
      {section !== 'rights' && <a href="#/rights">Artwork rights</a>}
    </div>
  </article>;
}