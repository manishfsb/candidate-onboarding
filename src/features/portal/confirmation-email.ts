function escapeText(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function confirmationEmail(fullName: string, jobTitle: string) {
  const [firstName] = fullName.trim().split(/\s+/, 1);
  const greeting = `Hi ${firstName},`;
  const thanks = "Thank you for applying to Niural. There are a lot of great companies out there, so we appreciate your interest in joining our team.";
  const review = (role: string) =>
    `Our team is reviewing your application for the ${role} role. If your skills and experience are a good match, we’ll reach out to discuss next steps.`;
  const signature = "Best regards,\nThe Niural Recruiting Team";

  return {
    subject: `Thank you - we’ve received your application for ${jobTitle}`,
    text: [greeting, thanks, review(jobTitle), signature].join("\n\n"),
    html: `<p style="margin:0 0 16px">${escapeText(greeting)}</p>
      <p style="margin:0 0 16px">${thanks}</p>
      <p style="margin:0 0 16px">${review(`<strong>${escapeText(jobTitle)}</strong>`)}</p>
      <p style="margin:0">${signature.replace("\n", "<br>")}</p>`,
  };
}
