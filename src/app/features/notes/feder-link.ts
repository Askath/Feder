const federLink = /^feder:\/\/(p[a-f0-9]{12})\/(n[a-f0-9]{12})$/;

export function parseFederLink(href: string) {
  const match = federLink.exec(href);
  return match && { projectId: match[1], noteId: match[2] };
}
