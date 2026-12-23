import crypto from 'node:crypto';
import {
  ChannelType,
  MessageFlags,
  PermissionsBitField,
  REST,
  Routes,
  type RawFile,
} from 'discord.js';

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const DISCORD_EPOCH = 1420070400000n;

export function verifyDiscordSignature(params: {
  publicKeyHex?: string;
  signatureHex?: string;
  timestamp?: string;
  rawBody: string | Buffer;
}): boolean {
  const pubHex = params.publicKeyHex?.trim() || '';
  const sigHex = params.signatureHex?.trim() || '';
  const timestamp = params.timestamp || '';
  if (!/^[0-9a-fA-F]{64}$/.test(pubHex) || !/^[0-9a-fA-F]{128}$/.test(sigHex) || !timestamp) {
    return false;
  }
  try {
    const pubDer = Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(pubHex, 'hex')]);
    const keyObj = crypto.createPublicKey({ key: pubDer, format: 'der', type: 'spki' });
    const bodyBuf = Buffer.isBuffer(params.rawBody)
      ? params.rawBody
      : Buffer.from(params.rawBody, 'utf8');
    const msgBuf = Buffer.concat([Buffer.from(timestamp, 'utf8'), bodyBuf]);
    const sigBuf = Buffer.from(sigHex, 'hex');
    return crypto.verify(null, msgBuf, keyObj, sigBuf);
  } catch {
    return false;
  }
}

export function snowflakeToDate(snowflake?: string | null): Date {
  if (!snowflake || !/^\d+$/.test(snowflake)) {
    return new Date();
  }
  try {
    const ms = (BigInt(snowflake) >> 22n) + DISCORD_EPOCH;
    return new Date(Number(ms));
  } catch {
    return new Date();
  }
}

export function buildDiscordAvatarUrl(user: {
  id: string;
  avatar?: string | null;
  discriminator?: string | null;
}): string {
  if (user.avatar) {
    const ext = user.avatar.startsWith('a_') ? 'gif' : 'png';
    return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.${ext}`;
  }
  try {
    const index = Number((BigInt(user.id) >> 22n) % 6n);
    return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
  } catch {
    return 'https://cdn.discordapp.com/embed/avatars/0.png';
  }
}

export class RestCollection<K, V> extends Map<K, V> {
  find(predicate: (value: V, key: K) => boolean): V | undefined {
    for (const [k, v] of this.entries()) {
      if (predicate(v, k)) return v;
    }
    return undefined;
  }
}

function resolveFlags(rawFlags?: unknown, ephemeral?: boolean): number | undefined {
  let total = 0;
  if (ephemeral) {
    total |= MessageFlags.Ephemeral;
  }
  if (typeof rawFlags === 'number') {
    total |= rawFlags;
  } else if (Array.isArray(rawFlags)) {
    for (const flag of rawFlags) {
      if (typeof flag === 'number') total |= flag;
    }
  }
  return total > 0 ? total : undefined;
}

export function serializeDiscordPayload(payload: Record<string, any> | string): {
  body: Record<string, any>;
  files?: RawFile[];
} {
  if (typeof payload === 'string') {
    return { body: { content: payload } };
  }
  const body: Record<string, any> = {};
  if (payload.content !== undefined) body.content = payload.content;
  if (Array.isArray(payload.embeds)) {
    body.embeds = payload.embeds.map((e) => (e && typeof e.toJSON === 'function' ? e.toJSON() : e));
  }
  if (Array.isArray(payload.components)) {
    body.components = payload.components.map((c) =>
      c && typeof c.toJSON === 'function' ? c.toJSON() : c,
    );
  }
  const flags = resolveFlags(payload.flags, Boolean(payload.ephemeral));
  if (flags !== undefined) {
    body.flags = flags;
  }
  if (payload.reply && typeof payload.reply === 'object' && payload.reply.messageReference) {
    body.message_reference = {
      message_id: String(payload.reply.messageReference),
      fail_if_not_exists: Boolean(payload.reply.failIfNotExists ?? false),
    };
  }
  if (payload.allowedMentions && typeof payload.allowedMentions === 'object') {
    body.allowed_mentions = {
      ...(payload.allowedMentions.repliedUser !== undefined
        ? { replied_user: Boolean(payload.allowedMentions.repliedUser) }
        : {}),
      ...(Array.isArray(payload.allowedMentions.parse)
        ? { parse: payload.allowedMentions.parse }
        : {}),
    };
  }

  let files: RawFile[] | undefined;
  if (Array.isArray(payload.files) && payload.files.length > 0) {
    const parsedFiles: RawFile[] = [];
    for (const f of payload.files) {
      const rawData = f?.attachment ?? f?.data;
      if (!rawData) continue;
      const buf = Buffer.isBuffer(rawData)
        ? rawData
        : rawData instanceof Uint8Array
          ? Buffer.from(rawData)
          : typeof rawData === 'string'
            ? Buffer.from(rawData)
            : null;
      if (!buf) continue;
      parsedFiles.push({
        name: typeof f?.name === 'string' && f.name.trim() ? f.name : 'attachment',
        data: buf,
      });
    }
    if (parsedFiles.length > 0) {
      files = parsedFiles;
    }
  }

  return { body, files };
}

function serializePermissionOverwrites(overwrites?: Array<Record<string, any>>): Array<Record<string, any>> | undefined {
  if (!Array.isArray(overwrites) || overwrites.length === 0) return undefined;
  const combineBits = (val: unknown): string | undefined => {
    if (val === undefined || val === null) return undefined;
    if (Array.isArray(val)) {
      let mask = 0n;
      for (const item of val) {
        if (item !== undefined && item !== null) {
          mask |= BigInt(item);
        }
      }
      return mask.toString();
    }
    return BigInt(val as bigint | number | string).toString();
  };
  return overwrites.map((ow) => ({
    id: String(ow.id),
    type: ow.type ?? 0,
    ...(ow.allow !== undefined ? { allow: combineBits(ow.allow) } : {}),
    ...(ow.deny !== undefined ? { deny: combineBits(ow.deny) } : {}),
  }));
}

export interface RawApiChannel {
  id: string;
  name?: string | null;
  type: number;
  topic?: string | null;
  guild_id?: string;
  parent_id?: string | null;
  position?: number | null;
  thread_metadata?: { archived?: boolean } | null;
}

export interface RawApiMessage {
  id: string;
  channel_id: string;
  author?: { id: string; username?: string };
  content?: string;
  components?: Array<Record<string, any>>;
  attachments?: Array<{ id: string; url: string; filename?: string; content_type?: string; size?: number }>;
  thread?: RawApiChannel | null;
}

export interface RawApiMember {
  user?: {
    id: string;
    username: string;
    global_name?: string | null;
    avatar?: string | null;
    bot?: boolean;
  };
  nick?: string | null;
  joined_at?: string | null;
}

export function createRestMessage(rest: REST, raw: RawApiMessage, fallbackChannelId?: string) {
  const channelId = raw.channel_id || fallbackChannelId || '';
  const attachmentList = Array.isArray(raw.attachments) ? raw.attachments : [];
  const rawComponents = Array.isArray(raw.components) ? raw.components : [];
  const normalizedComponents = rawComponents.map((row) => ({
    ...row,
    components: Array.isArray(row.components)
      ? row.components.map((comp: Record<string, any>) => ({
          ...comp,
          customId: comp.custom_id ?? comp.customId,
        }))
      : [],
  }));

  return {
    id: raw.id,
    channelId,
    author: { id: raw.author?.id || '' },
    components: normalizedComponents,
    attachments: {
      first: () => attachmentList[0] || null,
    },
    thread: raw.thread ? createRestChannel(rest, raw.thread, channelId) : null,
    edit: async (payload: Record<string, any>) => {
      const { body, files } = serializeDiscordPayload(payload);
      const updated = (await rest.patch(Routes.channelMessage(channelId, raw.id), {
        body,
        ...(files ? { files } : {}),
      })) as RawApiMessage;
      return createRestMessage(rest, updated, channelId);
    },
    startThread: async (opts: {
      name: string;
      autoArchiveDuration?: number;
      reason?: string;
    }) => {
      const created = (await rest.post(Routes.threads(channelId, raw.id), {
        body: {
          name: opts.name,
          auto_archive_duration: opts.autoArchiveDuration ?? 1440,
        },
        ...(opts.reason ? { reason: opts.reason } : {}),
      })) as RawApiChannel;
      return createRestChannel(rest, created, raw.channel_id);
    },
  };
}

export function createRestChannel(rest: REST, raw: RawApiChannel, fallbackGuildId?: string) {
  const channelType = typeof raw.type === 'number' ? raw.type : ChannelType.GuildText;
  const guildId = raw.guild_id || fallbackGuildId || '';

  const channelObj = {
    id: raw.id,
    name: raw.name || 'channel',
    topic: raw.topic ?? null,
    type: channelType,
    guildId,
    parentId: raw.parent_id ?? null,
    rawPosition: raw.position ?? 0,
    archived: Boolean(raw.thread_metadata?.archived),
    isTextBased: () =>
      [
        ChannelType.GuildText,
        ChannelType.GuildAnnouncement,
        ChannelType.PublicThread,
        ChannelType.PrivateThread,
        ChannelType.AnnouncementThread,
      ].includes(channelType),
    isDMBased: () => channelType === ChannelType.DM || channelType === ChannelType.GroupDM,
    isThread: () =>
      channelType === ChannelType.PublicThread ||
      channelType === ChannelType.PrivateThread ||
      channelType === ChannelType.AnnouncementThread,
    send: async (payload: Record<string, any> | string) => {
      const { body, files } = serializeDiscordPayload(payload);
      const sent = (await rest.post(Routes.channelMessages(raw.id), {
        body,
        ...(files ? { files } : {}),
      })) as RawApiMessage;
      return createRestMessage(rest, sent, raw.id);
    },
    setArchived: async (archived: boolean) => {
      const patched = (await rest.patch(Routes.channel(raw.id), {
        body: { archived },
      })) as RawApiChannel;
      channelObj.archived = Boolean(patched.thread_metadata?.archived ?? archived);
      return channelObj;
    },
    messages: {
      fetch: async (target: string | { limit?: number }) => {
        if (typeof target === 'string') {
          const msg = (await rest.get(Routes.channelMessage(raw.id, target))) as RawApiMessage;
          return createRestMessage(rest, msg, raw.id);
        }
        const limit = String(target?.limit ?? 30);
        const list = (await rest.get(Routes.channelMessages(raw.id), {
          query: new URLSearchParams({ limit }),
        })) as RawApiMessage[];
        const col = new RestCollection<string, ReturnType<typeof createRestMessage>>();
        for (const item of Array.isArray(list) ? list : []) {
          col.set(item.id, createRestMessage(rest, item, raw.id));
        }
        return col;
      },
    },
    threads: {
      create: async (opts: { name: string; autoArchiveDuration?: number; reason?: string }) => {
        const created = (await rest.post(Routes.threads(raw.id), {
          body: {
            name: opts.name,
            type: ChannelType.PublicThread,
            auto_archive_duration: opts.autoArchiveDuration ?? 1440,
          },
          ...(opts.reason ? { reason: opts.reason } : {}),
        })) as RawApiChannel;
        return createRestChannel(rest, created, guildId);
      },
    },
  };

  return channelObj;
}

export type RestChannelWrapper = ReturnType<typeof createRestChannel>;

export function createRestGuild(
  rest: REST,
  initial: { id: string; name?: string; premiumTier?: number },
) {
  const channelCache = new RestCollection<string, RestChannelWrapper>();
  const guildObj = {
    id: initial.id,
    name: initial.name || '',
    premiumTier: initial.premiumTier ?? 0,
    roles: {
      everyone: { id: initial.id },
    },
    channels: {
      cache: channelCache,
      fetch: async (channelId?: string) => {
        if (channelId) {
          const cached = channelCache.get(channelId);
          if (cached) return cached;
          const ch = (await rest.get(Routes.channel(channelId))) as RawApiChannel;
          const wrapped = createRestChannel(rest, ch, guildObj.id);
          channelCache.set(wrapped.id, wrapped);
          return wrapped;
        }
        const rawList = (await rest.get(Routes.guildChannels(guildObj.id))) as RawApiChannel[];
        channelCache.clear();
        for (const ch of Array.isArray(rawList) ? rawList : []) {
          const wrapped = createRestChannel(rest, ch, guildObj.id);
          channelCache.set(wrapped.id, wrapped);
        }
        return channelCache;
      },
      create: async (opts: {
        name: string;
        type?: number;
        topic?: string;
        permissionOverwrites?: Array<Record<string, any>>;
      }) => {
        const created = (await rest.post(Routes.guildChannels(guildObj.id), {
          body: {
            name: opts.name,
            type: opts.type ?? ChannelType.GuildText,
            ...(opts.topic ? { topic: opts.topic } : {}),
            ...(opts.permissionOverwrites
              ? { permission_overwrites: serializePermissionOverwrites(opts.permissionOverwrites) }
              : {}),
          },
        })) as RawApiChannel;
        const wrapped = createRestChannel(rest, created, guildObj.id);
        channelCache.set(wrapped.id, wrapped);
        return wrapped;
      },
    },
    members: {
      cache: new RestCollection<string, any>(),
      fetch: async (target?: string | { time?: number }) => {
        if (typeof target === 'string') {
          const rawMember = (await rest.get(
            Routes.guildMember(guildObj.id, target),
          )) as RawApiMember;
          return {
            id: rawMember.user?.id || target,
            user: rawMember.user,
            displayName: rawMember.nick || rawMember.user?.global_name || rawMember.user?.username || target,
            joinedAt: rawMember.joined_at ? new Date(rawMember.joined_at) : null,
            kick: async (reason?: string) => {
              await rest.delete(Routes.guildMember(guildObj.id, target), {
                ...(reason ? { reason } : {}),
              });
            },
          };
        }

        const all = new RestCollection<string, any>();
        let after: string | undefined;
        for (let page = 0; page < 10; page += 1) {
          const query = new URLSearchParams({ limit: '1000' });
          if (after) query.set('after', after);
          const chunk = (await rest.get(Routes.guildMembers(guildObj.id), {
            query,
          })) as RawApiMember[];
          if (!Array.isArray(chunk) || chunk.length === 0) break;
          for (const gm of chunk) {
            if (!gm.user?.id) continue;
            const u = gm.user;
            all.set(u.id, {
              id: u.id,
              user: {
                id: u.id,
                username: u.username,
                displayName: u.global_name || u.username,
                bot: Boolean(u.bot),
                createdAt: snowflakeToDate(u.id),
                displayAvatarURL: () => buildDiscordAvatarUrl(u),
              },
              displayName: gm.nick || u.global_name || u.username,
              joinedAt: gm.joined_at ? new Date(gm.joined_at) : null,
            });
          }
          if (chunk.length < 1000) break;
          after = chunk[chunk.length - 1]?.user?.id;
          if (!after) break;
        }
        guildObj.members.cache = all;
        return all;
      },
    },
    emojis: {
      cache: new RestCollection<string, { id: string; name: string; animated?: boolean }>(),
      fetch: async () => {
        const rawList = (await rest.get(Routes.guildEmojis(guildObj.id))) as Array<{
          id?: string | null;
          name?: string | null;
          animated?: boolean | null;
        }>;
        const nextCache = new RestCollection<string, { id: string; name: string; animated?: boolean }>();
        for (const em of Array.isArray(rawList) ? rawList : []) {
          if (!em?.id || !em?.name) continue;
          nextCache.set(em.id, {
            id: em.id,
            name: em.name,
            animated: Boolean(em.animated),
          });
        }
        guildObj.emojis.cache = nextCache;
        return nextCache;
      },
    },
  };

  return guildObj;
}

export type RestGuildWrapper = ReturnType<typeof createRestGuild>;

function findOptionValue(options: Array<Record<string, any>> | undefined, name: string): any {
  if (!Array.isArray(options)) return undefined;
  for (const opt of options) {
    if (opt.type === 1 && Array.isArray(opt.options)) {
      const nested = findOptionValue(opt.options, name);
      if (nested !== undefined) return nested;
    }
    if (opt.name === name) return opt.value;
  }
  return undefined;
}

function findModalField(
  components: Array<Record<string, any>> | undefined,
  customId: string,
): Record<string, any> | undefined {
  if (!Array.isArray(components)) return undefined;
  for (const comp of components) {
    if (!comp || typeof comp !== 'object') continue;
    if ((comp.custom_id || comp.customId) === customId) {
      return comp;
    }
    if (comp.component && typeof comp.component === 'object') {
      if ((comp.component.custom_id || comp.component.customId) === customId) {
        return comp.component;
      }
      const nested = findModalField([comp.component], customId);
      if (nested) return nested;
    }
    if (Array.isArray(comp.components)) {
      const nested = findModalField(comp.components, customId);
      if (nested) return nested;
    }
  }
  return undefined;
}

export function createHttpInteractionBridge(params: {
  raw: Record<string, any>;
  rest: REST;
  applicationId: string;
  resolveGuildInfo: (guildId: string) => Promise<RestGuildWrapper | undefined>;
  knownGuild?: RestGuildWrapper;
}) {
  const { raw, rest, applicationId, knownGuild } = params;
  const interactionToken = String(raw.token || '');
  const data = (raw.data && typeof raw.data === 'object' ? raw.data : {}) as Record<string, any>;
  const resolved = (data.resolved && typeof data.resolved === 'object' ? data.resolved : {}) as Record<
    string,
    any
  >;
  const rawUser = raw.member?.user || raw.user || { id: 'unknown', username: 'unknown' };

  let resolveInitial!: (payload: Record<string, any>) => void;
  let resolvedAlready = false;
  const initialResponsePromise = new Promise<Record<string, any>>((resolve) => {
    resolveInitial = (payload) => {
      if (resolvedAlready) return;
      resolvedAlready = true;
      resolve(payload);
    };
  });

  const guildId: string | null = raw.guild_id ? String(raw.guild_id) : null;
  const guildObj: RestGuildWrapper | null =
    knownGuild ||
    (guildId
      ? createRestGuild(rest, {
          id: guildId,
          name: raw.guild?.name,
          premiumTier: raw.guild?.premium_tier,
        })
      : null);

  if (guildObj && raw.channel && typeof raw.channel === 'object') {
    const wrappedCh = createRestChannel(rest, raw.channel as RawApiChannel, guildId || undefined);
    guildObj.channels.cache.set(wrappedCh.id, wrappedCh);
  }

  const channelObj =
    raw.channel && typeof raw.channel === 'object'
      ? createRestChannel(rest, raw.channel as RawApiChannel, guildId || undefined)
      : null;

  const interactionType = Number(raw.type);
  const componentType = Number(data.component_type || 0);

  const sendInitial = (type: number, responseData?: Record<string, any>) => {
    resolveInitial({
      type,
      ...(responseData !== undefined ? { data: responseData } : {}),
    });
  };

  let memberPermissions: PermissionsBitField | null = null;
  if (raw.member) {
    try {
      const rawPerms = raw.member.permissions;
      memberPermissions =
        rawPerms !== undefined && rawPerms !== null && rawPerms !== ''
          ? new PermissionsBitField(BigInt(rawPerms))
          : new PermissionsBitField(0n);
    } catch {
      memberPermissions = new PermissionsBitField(0n);
    }
  }

  const bridge = {
    id: String(raw.id || ''),
    guildId,
    channelId: raw.channel_id ? String(raw.channel_id) : raw.channel?.id ? String(raw.channel.id) : null,
    commandName: typeof data.name === 'string' ? data.name : '',
    customId: typeof data.custom_id === 'string' ? data.custom_id : '',
    values: Array.isArray(data.values) ? data.values.map(String) : [],
    deferred: false,
    replied: false,
    guild: guildObj,
    channel: channelObj,
    user: {
      id: String(rawUser.id),
      username: String(rawUser.username || 'user'),
      displayName: String(rawUser.global_name || rawUser.username || 'user'),
      createdAt: snowflakeToDate(String(rawUser.id)),
      displayAvatarURL: () => buildDiscordAvatarUrl(rawUser),
    },
    member: raw.member
      ? {
          joinedAt: raw.member.joined_at ? new Date(raw.member.joined_at) : null,
          permissions: memberPermissions,
        }
      : null,
    memberPermissions,
    isChatInputCommand: () => interactionType === 2,
    isButton: () => interactionType === 3 && componentType === 2,
    isStringSelectMenu: () => interactionType === 3 && componentType === 3,
    isModalSubmit: () => interactionType === 5,
    isRepliable: () => interactionType === 2 || interactionType === 3 || interactionType === 5,
    isFromMessage: () => Boolean(raw.message),
    options: {
      getString: (name: string) => {
        const v = findOptionValue(data.options, name);
        return typeof v === 'string' ? v : null;
      },
      getInteger: (name: string) => {
        const v = findOptionValue(data.options, name);
        return typeof v === 'number' && Number.isInteger(v) ? v : null;
      },
      getBoolean: (name: string) => {
        const v = findOptionValue(data.options, name);
        return typeof v === 'boolean' ? v : null;
      },
      getSubcommand: () => {
        if (!Array.isArray(data.options)) return '';
        const sub = data.options.find((o: any) => o.type === 1);
        return sub?.name ? String(sub.name) : '';
      },
      getChannel: (name: string) => {
        const chId = findOptionValue(data.options, name);
        if (typeof chId !== 'string') return null;
        const resolvedCh = resolved.channels?.[chId];
        if (resolvedCh) {
          return createRestChannel(rest, resolvedCh as RawApiChannel, guildId || undefined);
        }
        return guildObj?.channels.cache.get(chId) || null;
      },
      getAttachment: (name: string) => {
        const attId = findOptionValue(data.options, name);
        if (typeof attId !== 'string') return null;
        const att = resolved.attachments?.[attId];
        if (!att) return null;
        return {
          url: String(att.url),
          name: typeof att.filename === 'string' ? att.filename : 'attachment',
          contentType: typeof att.content_type === 'string' ? att.content_type : null,
          size: typeof att.size === 'number' ? att.size : undefined,
        };
      },
      getUser: (name: string) => {
        const uId = findOptionValue(data.options, name);
        if (typeof uId !== 'string') return null;
        const u = resolved.users?.[uId];
        if (!u) return null;
        return {
          id: String(u.id),
          username: String(u.username || 'user'),
          displayName: String(u.global_name || u.username || 'user'),
        };
      },
    },
    fields: {
      getTextInputValue: (customId: string) => {
        const comp = findModalField(data.components, customId);
        if (!comp) {
          throw new Error(`Modal field "${customId}" not found.`);
        }
        return typeof comp.value === 'string' ? comp.value : '';
      },
      getUploadedFiles: (customId: string) => {
        const comp = findModalField(data.components, customId);
        const ids: string[] = Array.isArray(comp?.values) ? comp.values.map(String) : [];
        const items = ids
          .map((id) => resolved.attachments?.[id])
          .filter(Boolean)
          .map((att: any) => ({
            url: String(att.url),
            name: typeof att.filename === 'string' ? att.filename : 'attachment',
            contentType: typeof att.content_type === 'string' ? att.content_type : null,
            size: typeof att.size === 'number' ? att.size : undefined,
          }));
        return {
          first: () => items[0],
        };
      },
    },
    deferReply: async (opts?: { ephemeral?: boolean }) => {
      if (bridge.deferred || bridge.replied) return;
      bridge.deferred = true;
      sendInitial(5, opts?.ephemeral ? { flags: MessageFlags.Ephemeral } : {});
    },
    deferUpdate: async () => {
      if (bridge.deferred || bridge.replied) return;
      bridge.deferred = true;
      sendInitial(6);
    },
    reply: async (opts: Record<string, any> | string) => {
      const { body, files } = serializeDiscordPayload(opts);
      if (!resolvedAlready) {
        bridge.replied = true;
        sendInitial(4, body);
        return;
      }
      bridge.replied = true;
      await rest.post(Routes.webhook(applicationId, interactionToken), {
        body,
        ...(files ? { files } : {}),
      });
    },
    editReply: async (opts: Record<string, any> | string) => {
      const { body, files } = serializeDiscordPayload(opts);
      bridge.replied = true;
      await rest.patch(Routes.webhookMessage(applicationId, interactionToken, '@original'), {
        body,
        ...(files ? { files } : {}),
      });
    },
    followUp: async (opts: Record<string, any> | string) => {
      const { body, files } = serializeDiscordPayload(opts);
      await rest.post(Routes.webhook(applicationId, interactionToken), {
        body,
        ...(files ? { files } : {}),
      });
    },
    update: async (opts: Record<string, any>) => {
      const { body, files } = serializeDiscordPayload(opts);
      if (!resolvedAlready) {
        bridge.replied = true;
        sendInitial(7, body);
        return;
      }
      bridge.replied = true;
      await rest.patch(Routes.webhookMessage(applicationId, interactionToken, '@original'), {
        body,
        ...(files ? { files } : {}),
      });
    },
    showModal: async (modal: Record<string, any>) => {
      const modalJson = modal && typeof modal.toJSON === 'function' ? modal.toJSON() : modal;
      bridge.replied = true;
      sendInitial(9, modalJson);
    },
  };

  return {
    interaction: bridge,
    initialResponsePromise,
    hasSentInitialResponse: () => resolvedAlready,
  };
}
